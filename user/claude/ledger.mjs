// Records what Claude Code sessions spend, in the same ledger as Pi (see
// ../lib/ledger.mjs). install.sh --user registers it in ~/.claude/settings.json
// as a Stop, SubagentStop and SessionEnd hook: each run reads the session's
// transcript and its subagents' transcripts and appends one line per project
// and branch for the API responses not recorded yet.
//
// Claude Code transcripts carry token counts but no cost, so responses are
// priced from ../lib/prices.mjs. A response is written once per content block,
// and resuming or forking copies earlier responses into the new session's
// file, so responses are counted by message id, once, across all sessions.
// Responses from before the first run are skipped: counting starts fresh.
//
// State lives in ~/.agent-kit/claude-code/: `since` (when counting started)
// and `seen` (message ids already counted). The hook never fails the turn:
// errors go to stderr and it exits 0.

import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { bucketFromBranch, git, openStore, projectName, projectRoot } from "../lib/ledger.mjs";
import { modelId, priceUsage } from "../lib/prices.mjs";

const TOOL = "claude-code";

/** The session's transcript and its subagents' transcripts, the ones that exist. */
export function transcripts(transcriptPath) {
	const subagents = join(dirname(transcriptPath), basename(transcriptPath, ".jsonl"), "subagents");
	const files = [transcriptPath];
	if (existsSync(subagents)) {
		for (const name of readdirSync(subagents).sort()) if (name.endsWith(".jsonl")) files.push(join(subagents, name));
	}
	return files.filter((file) => existsSync(file));
}

/**
 * API responses in transcript text that are new: after `since`, not in
 * `seen`, one per message id (the last line written for it). A line torn by a
 * write in progress is skipped and picked up on the next run.
 *
 * @param {string} text JSONL transcript
 * @param {Set<string>} seen
 * @param {string} since ISO time
 */
export function responses(text, seen, since) {
	const found = new Map();
	for (const raw of text.split("\n")) {
		if (!raw.includes('"assistant"')) continue; // cheap skip: transcripts are mostly other entries
		let entry;
		try {
			entry = JSON.parse(raw);
		} catch {
			continue;
		}
		const message = entry.message;
		if (entry.type !== "assistant" || !message?.id || !message.usage || message.model === "<synthetic>") continue;
		if (seen.has(message.id) || !(entry.timestamp >= since)) continue;
		found.set(message.id, {
			id: message.id,
			ts: entry.timestamp,
			session: entry.sessionId,
			cwd: entry.cwd,
			branch: entry.gitBranch || "-",
			model: message.model,
			usage: message.usage,
		});
	}
	return [...found.values()];
}

const tokensOf = (u) => ({
	input: u.input_tokens ?? 0,
	output: u.output_tokens ?? 0,
	cacheRead: u.cache_read_input_tokens ?? 0,
	cacheWrite: u.cache_creation_input_tokens ?? 0,
});

/**
 * Sums responses into ledger deltas, one per session, project and branch.
 * Models missing from the price table count tokens at $0 and are flagged.
 *
 * @param {ReturnType<typeof responses>} list
 * @param {(cwd: string) => {root: string, project: string}} where
 */
export function deltas(list, where) {
	const groups = new Map();
	for (const r of list) {
		const { root, project } = where(r.cwd);
		const key = `${r.session}\0${project}\0${r.branch}`;
		let g = groups.get(key);
		if (!g) {
			g = { ids: [], session: r.session, root, project, branch: r.branch, ts: r.ts, usd: 0, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, models: {} };
			groups.set(key, g);
		}
		g.ids.push(r.id);
		const usd = priceUsage(r.model, r.usage);
		const t = tokensOf(r.usage);
		const m = (g.models[`anthropic/${modelId(r.model)}`] ??= { usd: 0, tokens: 0 });
		if (usd === null) m.unpriced = true;
		m.usd += usd ?? 0;
		m.tokens += t.input + t.output + t.cacheRead + t.cacheWrite;
		g.usd += usd ?? 0;
		for (const k of Object.keys(t)) g.tokens[k] += t[k];
		if (r.ts > g.ts) g.ts = r.ts;
	}
	return [...groups.values()];
}

/**
 * The session's bucket: AGENT_BUCKET if set ("none" for none), else the one
 * this session used last, else the branch's last bucket in this project, else
 * a ticket id in the branch name.
 */
export function chooseBucket(lines, { session, project, branch }, env) {
	const given = env.AGENT_BUCKET?.trim();
	if (given) return given.toLowerCase() === "none" ? null : given;
	const mine = lines.filter((l) => l.tool === TOOL && l.session === session);
	if (mine.length) return mine.at(-1).bucket ?? null;
	const last = lines.findLast((l) => l.bucket && l.project === project && l.branch === branch);
	return last?.bucket ?? bucketFromBranch(branch);
}

/** Runs `fn` holding a lock directory, so concurrent hooks never count a response twice. */
async function withLock(dir, fn) {
	const lock = join(dir, "lock");
	const deadline = Date.now() + 5000;
	for (;;) {
		try {
			mkdirSync(lock);
			break;
		} catch (error) {
			if (error.code !== "EEXIST") throw error;
			if (Date.now() - statSync(lock, { throwIfNoEntry: false })?.mtimeMs > 30_000) rmSync(lock, { recursive: true, force: true });
			else if (Date.now() > deadline) throw new Error(`${lock} is held; skipping this run, the next one catches up`);
			else Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
		}
	}
	try {
		return await fn();
	} finally {
		rmSync(lock, { recursive: true, force: true });
	}
}

/**
 * One hook run. `input` is the JSON Claude Code passes on stdin.
 *
 * @param {{transcript_path?: string}} input
 * @param {Record<string, string | undefined>} [env]
 */
export async function record(input, env = process.env) {
	if (!input.transcript_path) return [];
	const dir = join(env.HOME || homedir(), ".agent-kit/claude-code");
	mkdirSync(dir, { recursive: true });
	const sinceFile = join(dir, "since");
	const seenFile = join(dir, "seen");
	if (!existsSync(sinceFile)) writeFileSync(sinceFile, `${new Date().toISOString()}\n`);
	const since = readFileSync(sinceFile, "utf8").trim();

	return withLock(dir, async () => {
		const seen = new Set(existsSync(seenFile) ? readFileSync(seenFile, "utf8").split("\n").filter(Boolean) : []);
		const found = transcripts(input.transcript_path).flatMap((file) => responses(readFileSync(file, "utf8"), seen, since));
		if (found.length === 0) return [];

		const places = new Map();
		const where = (cwd) => {
			if (!places.has(cwd)) {
				const root = projectRoot(cwd);
				places.set(cwd, { root, project: projectName(root, env) });
			}
			return places.get(cwd);
		};
		const groups = deltas(found, where);
		const store = openStore(groups[0].root, env);
		const history = await store.read();
		const written = [];
		for (const g of groups) {
			const line = {
				v: 2,
				ts: g.ts,
				tool: TOOL,
				host: hostname(),
				project: g.project,
				session: g.session,
				bucket: chooseBucket([...history, ...written], g, env),
				branch: g.branch,
				commit: git(g.root, "rev-parse", "--short", "-q", "--verify", "HEAD") ?? "-",
				usd: g.usd,
				tokens: g.tokens,
				models: g.models,
			};
			await store.append(line);
			appendFileSync(seenFile, g.ids.map((id) => `${id}\n`).join(""));
			written.push(line);
		}
		return written;
	});
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
	let text = "";
	process.stdin.setEncoding("utf8");
	process.stdin.on("data", (chunk) => (text += chunk));
	process.stdin.on("end", async () => {
		try {
			await record(JSON.parse(text || "{}"));
		} catch (error) {
			console.error(`agent-kit ledger: ${error.message}`);
		}
		process.exit(0);
	});
}
