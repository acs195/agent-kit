// The Claude Code ledger hook, against transcripts shaped like Claude Code's.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
// @ts-expect-error plain ESM without type declarations
import { chooseBucket, record } from "../user/claude/ledger.mjs";
// @ts-expect-error plain ESM without type declarations
import { EVENTS, withLedgerHooks } from "../user/claude/settings.mjs";

const kit = join(import.meta.dirname, "..");
const M = 1_000_000;

type Line = { tool: string; session: string; project: string; branch: string; bucket: string | null; usd: number; tokens: Record<string, number>; models: Record<string, { usd: number; unpriced?: boolean }> };

/** A home with a ledger, a project directory and a transcript directory. */
function setup(since = "2026-01-01T00:00:00.000Z") {
	const home = mkdtempSync(join(tmpdir(), "agent-kit-cc-"));
	const project = join(home, "work/app");
	mkdirSync(project, { recursive: true });
	const transcripts = join(home, ".claude/projects/-work-app");
	mkdirSync(transcripts, { recursive: true });
	mkdirSync(join(home, ".agent-kit/claude-code"), { recursive: true });
	writeFileSync(join(home, ".agent-kit/claude-code/since"), `${since}\n`);
	const env = { HOME: home, AGENT_LEDGER: "", AGENT_BUCKET: "" };
	const ledger = (): Line[] => {
		const file = join(home, ".agent-kit/ledger.jsonl");
		return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];
	};
	return { home, project, transcripts, env, ledger };
}

/** One API response as Claude Code writes it: a line per content block, the same usage on each. */
function response(o: { id: string; session: string; cwd: string; ts?: string; model?: string; branch?: string; usage?: object; blocks?: number }) {
	const usage = o.usage ?? { input_tokens: M, output_tokens: 0 };
	return Array.from({ length: o.blocks ?? 2 }, (_, i) =>
		JSON.stringify({
			type: "assistant",
			uuid: `${o.id}-${i}`,
			timestamp: o.ts ?? "2026-11-11T10:00:00.000Z",
			sessionId: o.session,
			cwd: o.cwd,
			gitBranch: o.branch ?? "main",
			requestId: `req_${o.id}`,
			message: { id: o.id, model: o.model ?? "claude-opus-5-5", usage },
		}),
	).join("\n") + "\n";
}

const noise = (session: string) => `${JSON.stringify({ type: "user", sessionId: session, message: { content: 'say "assistant"' } })}\n{"type":"assistant","torn`;

test("counts each response once across runs, block lines and a resumed copy; includes subagents", async () => {
	const { project, transcripts, env, ledger } = setup();
	const main = join(transcripts, "s1.jsonl");
	writeFileSync(main, response({ id: "m1", session: "s1", cwd: project }) + noise("s1"));
	mkdirSync(join(transcripts, "s1/subagents"), { recursive: true });
	writeFileSync(join(transcripts, "s1/subagents/agent-a.jsonl"), response({ id: "a1", session: "s1", cwd: project, model: "claude-haiku-5-5", usage: { input_tokens: 10_000, output_tokens: 0 } }));

	await record({ transcript_path: main }, env);
	await record({ transcript_path: main }, env); // nothing new
	appendFileSync(main, `\n${response({ id: "m2", session: "s1", cwd: project })}`);
	await record({ transcript_path: main }, env);

	// Resuming copies m1 and m2 into a new session's file, then adds m3.
	const resumed = join(transcripts, "s2.jsonl");
	writeFileSync(resumed, readFileSync(main, "utf8") + response({ id: "m3", session: "s2", cwd: project }));
	await record({ transcript_path: resumed }, env);

	const lines = ledger();
	assert.deepEqual(lines.map((l) => [l.session, l.usd]), [["s1", 4 + 0.001], ["s1", 4], ["s2", 4]]);
	assert.equal(lines[0].tool, "claude-code");
	assert.equal(lines[0].project, "~/work/app");
	assert.deepEqual(Object.keys(lines[0].models).sort(), ["anthropic/claude-haiku-5-5", "anthropic/claude-opus-5-5"]);
	assert.equal(lines[0].tokens.input, M + 10_000);
});

test("skips responses from before counting started", async () => {
	const { project, transcripts, env, ledger } = setup("2026-11-11T09:00:00.000Z");
	const main = join(transcripts, "s1.jsonl");
	writeFileSync(main, response({ id: "old", session: "s1", cwd: project, ts: "2026-11-11T08:59:59.000Z" }) + response({ id: "new", session: "s1", cwd: project }));
	await record({ transcript_path: main }, env);
	assert.deepEqual(ledger().map((l) => l.usd), [4]);
});

test("splits a session by branch and project, keeping its bucket, and flags models without a price", async () => {
	const { home, project, transcripts, env, ledger } = setup();
	const other = join(home, "scratch");
	mkdirSync(other);
	const main = join(transcripts, "s1.jsonl");
	writeFileSync(
		main,
		response({ id: "m1", session: "s1", cwd: project, branch: "main" }) +
			response({ id: "m2", session: "s1", cwd: project, branch: "feat/PROJ-4-x" }) +
			response({ id: "m3", session: "s1", cwd: other, branch: "", model: "claude-future-9" }),
	);
	await record({ transcript_path: main }, env);
	const lines = ledger();
	assert.deepEqual(lines.map((l) => [l.project, l.branch, l.bucket]), [
		["~/work/app", "main", null],
		["~/work/app", "feat/PROJ-4-x", null], // a session keeps its bucket, as in Pi
		["~/scratch", "-", null],
	]);
	assert.deepEqual(lines[2].models["anthropic/claude-future-9"], { usd: 0, tokens: M, unpriced: true });
});

test("bucket: AGENT_BUCKET, then the session's last, then the branch's last, then the branch name", () => {
	const where = { session: "s9", project: "p", branch: "feat/AB-1-y" };
	const history = [
		{ tool: "pi", session: "s1", project: "p", branch: "feat/AB-1-y", bucket: "BRANCH-B" },
		{ tool: "claude-code", session: "s9", project: "p", branch: "main", bucket: "MINE" },
	];
	assert.equal(chooseBucket(history, where, { AGENT_BUCKET: "GIVEN" }), "GIVEN");
	assert.equal(chooseBucket(history, where, { AGENT_BUCKET: "none" }), null);
	assert.equal(chooseBucket(history, where, {}), "MINE");
	assert.equal(chooseBucket(history.slice(0, 1), where, {}), "BRANCH-B");
	assert.equal(chooseBucket([], where, {}), "AB-1");
});

test("the hook reads Claude Code's stdin, and exits 0 even when it cannot record", () => {
	const { project, transcripts, env, ledger } = setup();
	const main = join(transcripts, "s1.jsonl");
	writeFileSync(main, response({ id: "m1", session: "s1", cwd: project }));
	// Run through a symlink, as from ~/warehouse when the checkout lives elsewhere.
	const linked = join(mkdtempSync(join(tmpdir(), "agent-kit-link-")), "kit");
	symlinkSync(kit, linked);
	const hook = join(linked, "user/claude/ledger.mjs");
	const input = JSON.stringify({ session_id: "s1", transcript_path: main, cwd: project, hook_event_name: "Stop" });
	execFileSync("node", [hook], { input, env: { ...process.env, ...env } });
	assert.equal(ledger().length, 1);

	appendFileSync(main, response({ id: "m2", session: "s1", cwd: project }));
	const broken = spawnSync("node", [hook], { input, encoding: "utf8", env: { ...process.env, ...env, AGENT_LEDGER: "https://nowhere" } });
	assert.equal(broken.status, 0);
	assert.match(broken.stderr, /agent-kit ledger: .*no store for that/);
	assert.ok(!existsSync(join(env.HOME, ".agent-kit/claude-code/lock")), "the lock is released after a failure");
});

test("adds one ledger hook per event and keeps every other setting and hook", () => {
	const settings = {
		model: "opus",
		hooks: { Stop: [{ hooks: [{ type: "command", command: "notify-send done" }] }], PreToolUse: [{ matcher: "Bash", hooks: [] }] },
	};
	const once = withLedgerHooks(settings, 'node "/old/kit/user/claude/ledger.mjs"');
	const twice = withLedgerHooks(once, 'node "/new/kit/user/claude/ledger.mjs"');
	assert.equal(twice.model, "opus");
	assert.deepEqual(twice.hooks.PreToolUse, settings.hooks.PreToolUse);
	for (const event of EVENTS) {
		const commands = twice.hooks[event].flatMap((g: { hooks: { command: string }[] }) => g.hooks.map((h) => h.command));
		assert.deepEqual(commands.filter((c: string) => c.includes("ledger.mjs")), ['node "/new/kit/user/claude/ledger.mjs"'], event);
	}
	assert.equal(twice.hooks.Stop[0].hooks[0].command, "notify-send done");
});
