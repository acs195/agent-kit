/**
 * Managed by agent-kit; change it there, not in the project.
 *
 * Records what each Pi session spends, through the store in
 * scripts/lib/ledger.mjs (by default .agent/costs.jsonl at the project root:
 * the nearest directory above Pi's working directory that holds AGENTS.md, or
 * else the git top level).
 *
 * Each line is a delta: the usage since this session's previous line, tagged
 * with the cost bucket and the branch at the time it was written. So summing
 * lines never double counts, switching bucket or branch splits a session's
 * cost, and a crash loses at most the turn in progress. Entries that already
 * exist when a session starts (a resumed session, or the history a fork
 * copies) were counted before and are skipped.
 *
 * Cost bucket: what the session's spend is for, such as a ticket id. It is
 * chosen once per session and stored in the session so resuming keeps it. In
 * order: the bucket already in the session, --bucket or AGENT_BUCKET ("none"
 * for no bucket), a picker when there is a UI, and otherwise the suggestion
 * (the branch's last bucket, or a ticket id in the branch name). The picker
 * opens when the first prompt is sent, before the model runs: Pi cannot hold
 * a dialog open while it is still starting up.
 *
 * Commands: /bucket [name|none] switches bucket; /cost shows the session,
 * bucket and branch totals.
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { hostname } from "node:os";
import { dirname, join } from "node:path";
import { bucketFromBranch, bucketSummaries, openStore, projectName } from "../../scripts/lib/ledger.mjs";

type Usage = {
	input?: number;
	output?: number;
	cacheRead?: number;
	cacheWrite?: number;
	totalTokens?: number;
	cost?: { total?: number };
};

// Loose on purpose: usage sits on different entry types (assistant and tool
// result messages, usage entries, compaction and branch summaries).
type AnyEntry = {
	id: string;
	type: string;
	usage?: Usage;
	provider?: string;
	model?: string;
	customType?: string;
	data?: unknown;
	message?: { role?: string; usage?: Usage; provider?: string; model?: string };
};

export type Delta = {
	usd: number;
	tokens: { input: number; output: number; cacheRead: number; cacheWrite: number };
	models: Record<string, { usd: number; tokens: number }>;
};

type Store = ReturnType<typeof openStore>;

const BUCKET_ENTRY = "agent-kit.bucket";
const NEW = "new…";
const NONE = "none";

/** Sums usage from entries not in `seen`, adding them to it. Null if nothing new cost anything. */
export function collect(entries: AnyEntry[], seen: Set<string>): Delta | null {
	const delta: Delta = { usd: 0, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, models: {} };
	let found = false;
	for (const entry of entries) {
		if (seen.has(entry.id)) continue;
		seen.add(entry.id);
		const usage = entry.usage ?? entry.message?.usage;
		if (!usage) continue;
		found = true;
		const provider = entry.provider ?? entry.message?.provider;
		const model = entry.model ?? entry.message?.model;
		const key = model ? (provider ? `${provider}/${model}` : model) : entry.type;
		const usd = usage.cost?.total ?? 0;
		const input = usage.input ?? 0;
		const output = usage.output ?? 0;
		const cacheRead = usage.cacheRead ?? 0;
		const cacheWrite = usage.cacheWrite ?? 0;
		delta.usd += usd;
		delta.tokens.input += input;
		delta.tokens.output += output;
		delta.tokens.cacheRead += cacheRead;
		delta.tokens.cacheWrite += cacheWrite;
		const m = (delta.models[key] ??= { usd: 0, tokens: 0 });
		m.usd += usd;
		m.tokens += usage.totalTokens ?? input + output + cacheRead + cacheWrite;
	}
	return found ? delta : null;
}

/** The bucket stored in the session, if one was chosen: a name, or null for none. */
export function storedBucket(entries: AnyEntry[]): string | null | undefined {
	for (let i = entries.length - 1; i >= 0; i--) {
		const entry = entries[i];
		if (entry.type === "custom" && entry.customType === BUCKET_ENTRY) {
			return (entry.data as { bucket?: string | null } | undefined)?.bucket ?? null;
		}
	}
	return undefined;
}

/** "none" and blank mean no bucket. */
export function parseBucket(value: string | undefined): string | null {
	const name = value?.trim() ?? "";
	return name === "" || name.toLowerCase() === NONE ? null : name;
}

/**
 * Picker options, suggestion first. Labels carry totals; `value` maps a label
 * back to the bucket name.
 */
export function pickerOptions(
	summaries: ReturnType<typeof bucketSummaries>,
	suggestion: string | null,
	limit = 8,
): { labels: string[]; value: Map<string, string | null> } {
	const value = new Map<string, string | null>();
	const labels: string[] = [];
	const add = (label: string, bucket: string | null) => {
		labels.push(label);
		value.set(label, bucket);
	};
	const describe = (s: (typeof summaries)[number]) =>
		`$${s.usd.toFixed(2)} · ${s.sessions} session${s.sessions === 1 ? "" : "s"} · ${s.last.slice(0, 10)}`;
	if (suggestion) {
		const known = summaries.find((s) => s.bucket === suggestion);
		add(`${suggestion}  (suggested${known ? `, ${describe(known)}` : ", new"})`, suggestion);
	}
	for (const s of summaries.filter((s) => s.bucket !== suggestion).slice(0, limit)) {
		add(`${s.bucket}  ${describe(s)}`, s.bucket);
	}
	add(NEW, NEW);
	add(NONE, null);
	return { labels, value };
}

export default function (pi: ExtensionAPI) {
	let seen = new Set<string>();
	let bucket: string | null = null;
	let root: string | null = null;
	let project = "";
	let store: Store | null = null;
	let mustPick = false;

	pi.registerFlag("bucket", {
		description: 'Cost bucket for this session (a ticket id, a feature, or "none")',
		type: "string",
	});

	// Synchronous on purpose: these run while Pi may be shutting down, and a
	// child process awaited then can outlive the process that wanted its answer.
	function git(ctx: ExtensionContext, ...args: string[]): string | null {
		try {
			return execFileSync("git", args, { cwd: ctx.cwd, encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] }).trim();
		} catch {
			return null;
		}
	}

	function projectRoot(ctx: ExtensionContext): string | null {
		for (let dir = ctx.cwd; ; dir = dirname(dir)) {
			if (existsSync(join(dir, "AGENTS.md"))) return dir;
			if (dirname(dir) === dir) break;
		}
		return git(ctx, "rev-parse", "--show-toplevel");
	}

	function branchName(ctx: ExtensionContext): string {
		return git(ctx, "symbolic-ref", "--short", "-q", "HEAD") ?? git(ctx, "rev-parse", "--short", "HEAD") ?? "-";
	}

	async function write(ctx: ExtensionContext) {
		const delta = collect(ctx.sessionManager.getEntries() as AnyEntry[], seen);
		if (!delta || !store) return;
		try {
			await store.append({
				v: 2,
				ts: new Date().toISOString(),
				tool: "pi",
				host: hostname(),
				project,
				session: ctx.sessionManager.getSessionId(),
				bucket,
				branch: branchName(ctx),
				commit: git(ctx, "rev-parse", "--short", "-q", "--verify", "HEAD") ?? "-",
				...delta,
			});
		} catch (error) {
			if (ctx.hasUI) ctx.ui.notify(`Cost ledger: could not write to ${store.describe()}: ${error}`, "error");
		}
	}

	// Writes run one at a time, so no two count the same entries, and the
	// shutdown flush waits for a write still in flight from agent_settled
	// instead of finding its entries already counted and the process gone.
	let writing: Promise<void> = Promise.resolve();
	function flush(ctx: ExtensionContext): Promise<void> {
		writing = writing.then(() => write(ctx));
		return writing;
	}

	function setBucket(ctx: ExtensionContext, next: string | null) {
		bucket = next;
		mustPick = false;
		pi.appendEntry(BUCKET_ENTRY, { bucket: next });
		if (ctx.hasUI) ctx.ui.setStatus("agent-kit", `bucket: ${next ?? NONE}`);
	}

	/** The branch's most recent bucket, else a ticket id in the branch name. */
	async function suggestion(ctx: ExtensionContext): Promise<string | null> {
		const branch = branchName(ctx);
		const lines = store ? await store.read({ project, branch }) : [];
		const last = lines.findLast((line) => line.bucket);
		return last?.bucket ?? bucketFromBranch(branch);
	}

	/** Asks for a bucket. Cancelling the picker means none; cancelling "new…" asks again. */
	async function pick(ctx: ExtensionContext): Promise<string | null> {
		const summaries = bucketSummaries(store ? await store.read() : []);
		const { labels, value } = pickerOptions(summaries, await suggestion(ctx));
		for (;;) {
			const choice = await ctx.ui.select("Cost bucket for this session", labels);
			const picked = choice === undefined ? null : (value.get(choice) ?? null);
			if (picked !== NEW) return picked;
			const typed = await ctx.ui.input("New cost bucket", "a ticket id or a short name, e.g. PROJ-123");
			if (typed !== undefined) return parseBucket(typed);
		}
	}

	pi.on("session_start", async (_event, ctx) => {
		const entries = ctx.sessionManager.getEntries() as AnyEntry[];
		seen = new Set(entries.map((entry) => entry.id));
		bucket = null;
		store = null;
		mustPick = false;
		root = projectRoot(ctx);
		if (!root) return; // not a project: nothing to record, nothing to ask
		project = projectName(root);
		try {
			store = openStore(root);
		} catch (error) {
			if (ctx.hasUI) ctx.ui.notify(`Cost ledger off: ${(error as Error).message}`, "error");
			return;
		}

		const stored = storedBucket(ctx.sessionManager.getBranch() as AnyEntry[]);
		if (stored !== undefined) {
			bucket = stored;
			if (ctx.hasUI) ctx.ui.setStatus("agent-kit", `bucket: ${stored ?? NONE}`);
			return;
		}
		const given = pi.getFlag("bucket") ?? process.env.AGENT_BUCKET;
		if (typeof given === "string" && given.trim() !== "") return setBucket(ctx, parseBucket(given));
		if (!ctx.hasUI) return setBucket(ctx, await suggestion(ctx));
		mustPick = true;
		ctx.ui.setStatus("agent-kit", "bucket: chosen with the first prompt");
	});
	pi.on("before_agent_start", async (_event, ctx) => {
		if (mustPick) setBucket(ctx, await pick(ctx));
	});
	pi.on("agent_settled", (_event, ctx) => flush(ctx));
	pi.on("session_shutdown", (_event, ctx) => flush(ctx));

	pi.registerCommand("bucket", {
		description: "Switch this session's cost bucket: /bucket [name|none]",
		handler: async (args, ctx) => {
			if (!store) return ctx.ui.notify("Cost ledger is off for this directory.", "warning");
			await flush(ctx); // spend so far stays with the old bucket
			setBucket(ctx, args.trim() ? parseBucket(args) : await pick(ctx));
			ctx.ui.notify(`Cost bucket: ${bucket ?? NONE}`, "info");
		},
	});

	pi.registerCommand("cost", {
		description: "Show this session's spend and its bucket's and branch's totals",
		handler: async (_args, ctx) => {
			await flush(ctx);
			const session = collect(ctx.sessionManager.getEntries() as AnyEntry[], new Set());
			const parts = [`Session: $${(session?.usd ?? 0).toFixed(2)}`];
			if (store) {
				const sum = (lines: { usd?: number }[]) => lines.reduce((n, line) => n + (line.usd ?? 0), 0);
				if (bucket) parts.push(`bucket ${bucket}: $${sum(await store.read({ bucket })).toFixed(2)}`);
				const branch = branchName(ctx);
				parts.push(`branch ${branch}: $${sum(await store.read({ project, branch })).toFixed(2)}`);
			}
			ctx.ui.notify(parts.join(" · "), "info");
		},
	});
}
