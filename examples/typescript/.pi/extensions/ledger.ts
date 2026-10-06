/**
 * Managed by agent-kit; change it there, not in the project.
 *
 * Appends what each Pi session spends to .agent/costs.jsonl at the project root:
 * the nearest directory above Pi's working directory that holds AGENTS.md, or
 * else the git top level.
 *
 * Each line is a delta: the usage recorded since this session's previous line,
 * tagged with the branch checked out when it was written. So summing lines
 * never double counts, a session that switches branches splits its cost
 * between them, and a crash loses at most the turn in progress. Entries that
 * already exist when a session starts (a resumed session, or the history a
 * fork copies) were counted before and are skipped.
 *
 * Adds /cost: this session's spend and the current branch's total.
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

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
	message?: { role?: string; usage?: Usage; provider?: string; model?: string };
};

export type Delta = {
	usd: number;
	tokens: { input: number; output: number; cacheRead: number; cacheWrite: number };
	models: Record<string, { usd: number; tokens: number }>;
};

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

export default function (pi: ExtensionAPI) {
	let seen = new Set<string>();

	async function git(ctx: ExtensionContext, ...args: string[]): Promise<string | null> {
		const result = await pi.exec("git", args, { cwd: ctx.cwd, timeout: 5000 });
		return result.code === 0 ? result.stdout.trim() : null;
	}

	async function projectRoot(ctx: ExtensionContext): Promise<string | null> {
		for (let dir = ctx.cwd; ; dir = dirname(dir)) {
			if (existsSync(join(dir, "AGENTS.md"))) return dir;
			if (dirname(dir) === dir) break;
		}
		return git(ctx, "rev-parse", "--show-toplevel");
	}

	async function branchName(ctx: ExtensionContext): Promise<string> {
		return (await git(ctx, "symbolic-ref", "--short", "-q", "HEAD")) ?? (await git(ctx, "rev-parse", "--short", "HEAD")) ?? "-";
	}

	async function flush(ctx: ExtensionContext) {
		// Collect before any await so two flushes cannot count the same entries.
		const delta = collect(ctx.sessionManager.getEntries() as AnyEntry[], seen);
		if (!delta) return;
		const root = await projectRoot(ctx);
		if (!root) return;
		const line = {
			v: 1,
			ts: new Date().toISOString(),
			tool: "pi",
			session: ctx.sessionManager.getSessionId(),
			branch: await branchName(ctx),
			commit: (await git(ctx, "rev-parse", "--short", "-q", "--verify", "HEAD")) ?? "-",
			...delta,
		};
		mkdirSync(join(root, ".agent"), { recursive: true });
		appendFileSync(join(root, ".agent/costs.jsonl"), `${JSON.stringify(line)}\n`);
	}

	pi.on("session_start", (_event, ctx) => {
		seen = new Set(ctx.sessionManager.getEntries().map((entry) => entry.id));
	});
	pi.on("agent_settled", (_event, ctx) => flush(ctx));
	pi.on("session_shutdown", (_event, ctx) => flush(ctx));

	pi.registerCommand("cost", {
		description: "Show this session's spend and the current branch's total",
		handler: async (_args, ctx) => {
			await flush(ctx);
			const session = collect(ctx.sessionManager.getEntries() as AnyEntry[], new Set());
			const root = await projectRoot(ctx);
			const branch = await branchName(ctx);
			let branchUsd = 0;
			const ledger = root ? join(root, ".agent/costs.jsonl") : null;
			if (ledger && existsSync(ledger)) {
				for (const text of readFileSync(ledger, "utf8").split("\n")) {
					if (!text.trim()) continue;
					try {
						const line = JSON.parse(text);
						if (line.branch === branch) branchUsd += line.usd ?? 0;
					} catch {
						// a torn line from a crash; skip it
					}
				}
			}
			ctx.ui.notify(
				`Session: $${(session?.usd ?? 0).toFixed(2)} · ${branch}: $${branchUsd.toFixed(2)} (all tools)`,
				"info",
			);
		},
	});
}
