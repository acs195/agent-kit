// Managed by agent-kit; change it there, not in the project.
//
// Reports .agent/costs.jsonl (written by the harness, one line per usage delta)
// and .agent/verify.jsonl (written by scripts/verify) grouped by branch.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const HELP = `usage: scripts/cost [--branch <name>] [--json] [--dir <repo>]

  (no flags)       spend and verify results for every branch
  --branch <name>  one branch, split by model and by session
  --json           machine-readable output
  --dir <repo>     project root (scripts/cost passes its own)`;

export function readJsonl(path) {
	if (!existsSync(path)) return [];
	return readFileSync(path, "utf8")
		.split("\n")
		.filter((line) => line.trim())
		.flatMap((line) => {
			try {
				return [JSON.parse(line)];
			} catch {
				return [];
			}
		});
}

const totalTokens = (t = {}) => (t.input ?? 0) + (t.output ?? 0) + (t.cacheRead ?? 0) + (t.cacheWrite ?? 0);

export function byBranch(costs, verifies) {
	const rows = new Map();
	const row = (branch) => {
		if (!rows.has(branch)) {
			rows.set(branch, { branch, sessions: new Set(), usd: 0, tokens: 0, verifyRuns: 0, verifyPasses: 0, last: "" });
		}
		return rows.get(branch);
	};
	for (const c of costs) {
		const r = row(c.branch ?? "-");
		r.sessions.add(`${c.tool}:${c.session}`);
		r.usd += c.usd ?? 0;
		r.tokens += totalTokens(c.tokens);
		if (c.ts > r.last) r.last = c.ts;
	}
	for (const v of verifies) {
		const r = row(v.branch ?? "-");
		r.verifyRuns += 1;
		if (v.ok) r.verifyPasses += 1;
		if (v.ts > r.last) r.last = v.ts;
	}
	return [...rows.values()]
		.map((r) => ({ ...r, sessions: r.sessions.size }))
		.sort((a, b) => b.last.localeCompare(a.last));
}

export function branchDetail(costs, branch) {
	const models = new Map();
	const sessions = new Map();
	for (const c of costs.filter((c) => c.branch === branch)) {
		for (const [model, m] of Object.entries(c.models ?? {})) {
			const cur = models.get(model) ?? { model, usd: 0, tokens: 0 };
			cur.usd += m.usd ?? 0;
			cur.tokens += m.tokens ?? 0;
			models.set(model, cur);
		}
		const key = `${c.tool}:${c.session}`;
		const s = sessions.get(key) ?? { session: key, usd: 0, tokens: 0, first: c.ts, last: c.ts };
		s.usd += c.usd ?? 0;
		s.tokens += totalTokens(c.tokens);
		if (c.ts < s.first) s.first = c.ts;
		if (c.ts > s.last) s.last = c.ts;
		sessions.set(key, s);
	}
	return { models: [...models.values()].sort((a, b) => b.usd - a.usd), sessions: [...sessions.values()] };
}

const usd = (n) => `$${n.toFixed(2)}`;
const tok = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));

function table(header, rows) {
	const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => String(r[i]).length)));
	const line = (cells) => cells.map((c, i) => String(c).padEnd(widths[i])).join("  ").trimEnd();
	return [line(header), ...rows.map(line)].join("\n");
}

function main() {
	const { values } = parseArgs({
		options: {
			branch: { type: "string" },
			json: { type: "boolean", default: false },
			dir: { type: "string" },
			help: { type: "boolean", short: "h", default: false },
		},
	});
	if (values.help) return console.log(HELP);

	let dir = values.dir;
	if (!dir) {
		try {
			dir = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
		} catch {
			dir = process.cwd();
		}
	}
	const costs = readJsonl(join(dir, ".agent/costs.jsonl"));
	const verifies = readJsonl(join(dir, ".agent/verify.jsonl"));

	if (values.branch) {
		const detail = branchDetail(costs, values.branch);
		if (values.json) return console.log(JSON.stringify(detail, null, 2));
		const total = detail.sessions.reduce((n, s) => n + s.usd, 0);
		console.log(`${values.branch}: ${usd(total)} over ${detail.sessions.length} session(s)\n`);
		console.log(table(["model", "usd", "tokens"], detail.models.map((m) => [m.model, usd(m.usd), tok(m.tokens)])));
		console.log();
		console.log(
			table(
				["session", "usd", "tokens", "from", "to"],
				detail.sessions.map((s) => [s.session, usd(s.usd), tok(s.tokens), s.first.slice(0, 16), s.last.slice(0, 16)]),
			),
		);
		return;
	}

	const rows = byBranch(costs, verifies);
	if (values.json) return console.log(JSON.stringify(rows, null, 2));
	if (rows.length === 0) return console.log("No sessions or verify runs recorded yet in .agent/.");
	const total = rows.reduce((n, r) => n + r.usd, 0);
	console.log(
		table(
			["branch", "sessions", "tokens", "usd", "verify pass/runs", "last"],
			[
				...rows.map((r) => [r.branch, r.sessions, tok(r.tokens), usd(r.usd), `${r.verifyPasses}/${r.verifyRuns}`, r.last.slice(0, 10)]),
				["total", "", "", usd(total), "", ""],
			],
		),
	);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main();
