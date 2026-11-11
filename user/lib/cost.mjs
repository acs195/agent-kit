// agent-cost: reports the cost ledger (see ledger.mjs) by project, branch or
// bucket, with the verify results that a project's scripts/verify keeps in
// .agent/verify.jsonl. Run it from any directory.

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { bucketSummaries, openStore, projectName, projectRoot } from "./ledger.mjs";

const HELP = `usage: agent-cost [--projects | --branch <name> | --buckets | --bucket <name>] [--json]

  (no flags)       spend and verify results for every branch of this project
  --projects       every project: total, sessions, first and last use
  --branch <name>  one branch of this project, split by model and by session
  --buckets        every cost bucket, across projects
  --bucket <name>  one bucket: each session with its date, project, branch and cost
  --json           machine-readable output
  --dir <path>     the project to report on (default: the one holding this directory)

The ledger is ~/.agent-kit/ledger.jsonl unless AGENT_LEDGER points elsewhere.`;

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

/** Totals per project, most recently used first. */
export function byProject(costs) {
	const rows = new Map();
	for (const c of costs) {
		const name = c.project ?? "-";
		const r = rows.get(name) ?? { project: name, usd: 0, sessions: new Set(), first: c.ts, last: c.ts };
		r.usd += c.usd ?? 0;
		r.sessions.add(`${c.tool}:${c.session}`);
		if (c.ts < r.first) r.first = c.ts;
		if (c.ts > r.last) r.last = c.ts;
		rows.set(name, r);
	}
	return [...rows.values()]
		.map((r) => ({ ...r, sessions: r.sessions.size }))
		.sort((a, b) => b.last.localeCompare(a.last));
}

/** Spend per model, and per session with the projects and branches it touched. */
export function detail(costs) {
	const models = new Map();
	const sessions = new Map();
	for (const c of costs) {
		for (const [model, m] of Object.entries(c.models ?? {})) {
			const cur = models.get(model) ?? { model, usd: 0, tokens: 0 };
			cur.usd += m.usd ?? 0;
			cur.tokens += m.tokens ?? 0;
			models.set(model, cur);
		}
		const key = `${c.tool}:${c.session}`;
		const s = sessions.get(key) ?? { session: key, usd: 0, tokens: 0, first: c.ts, last: c.ts, projects: [], branches: [], hosts: [] };
		s.usd += c.usd ?? 0;
		s.tokens += totalTokens(c.tokens);
		if (c.ts < s.first) s.first = c.ts;
		if (c.ts > s.last) s.last = c.ts;
		for (const [list, value] of [[s.projects, c.project], [s.branches, c.branch], [s.hosts, c.host]]) {
			if (value && !list.includes(value)) list.push(value);
		}
		sessions.set(key, s);
	}
	return {
		usd: costs.reduce((n, c) => n + (c.usd ?? 0), 0),
		models: [...models.values()].sort((a, b) => b.usd - a.usd),
		sessions: [...sessions.values()].sort((a, b) => a.first.localeCompare(b.first)),
	};
}

const usd = (n) => `$${n.toFixed(2)}`;
const tok = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));
const day = (ts) => ts.slice(0, 16).replace("T", " ");

function table(header, rows) {
	const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => String(r[i]).length)));
	const line = (cells) => cells.map((c, i) => String(c).padEnd(widths[i])).join("  ").trimEnd();
	return [line(header), ...rows.map(line)].join("\n");
}

function printDetail(title, d, showProject) {
	console.log(`${title}: ${usd(d.usd)} over ${d.sessions.length} session(s)\n`);
	console.log(table(["model", "usd", "tokens"], d.models.map((m) => [m.model, usd(m.usd), tok(m.tokens)])));
	console.log();
	const header = ["started", "usd", "tokens", ...(showProject ? ["project"] : []), "branch", "session"];
	const rows = d.sessions.map((s) => [
		day(s.first),
		usd(s.usd),
		tok(s.tokens),
		...(showProject ? [s.projects.join(", ") || "-"] : []),
		s.branches.join(", ") || "-",
		s.session,
	]);
	console.log(table(header, rows));
}

async function main() {
	const { values } = parseArgs({
		options: {
			branch: { type: "string" },
			bucket: { type: "string" },
			buckets: { type: "boolean", default: false },
			projects: { type: "boolean", default: false },
			json: { type: "boolean", default: false },
			dir: { type: "string" },
			help: { type: "boolean", short: "h", default: false },
		},
	});
	if (values.help) return console.log(HELP);

	const dir = projectRoot(values.dir ?? process.cwd());
	const store = openStore(dir);
	const print = (data, text) => (values.json ? console.log(JSON.stringify(data, null, 2)) : text());

	if (values.projects) {
		const rows = byProject(await store.read());
		return print(rows, () => {
			if (rows.length === 0) return console.log(`No spend yet in ${store.describe()}.`);
			const total = rows.reduce((n, r) => n + r.usd, 0);
			console.log(
				table(
					["project", "usd", "sessions", "first", "last"],
					[
						...rows.map((r) => [r.project, usd(r.usd), r.sessions, r.first.slice(0, 10), r.last.slice(0, 10)]),
						["total", usd(total), "", "", ""],
					],
				),
			);
		});
	}
	if (values.buckets) {
		const rows = bucketSummaries(await store.read());
		return print(rows, () => {
			if (rows.length === 0) return console.log(`No buckets yet in ${store.describe()}.`);
			console.log(
				table(
					["bucket", "usd", "sessions", "first", "last", "projects"],
					rows.map((b) => [b.bucket, usd(b.usd), b.sessions, b.first.slice(0, 10), b.last.slice(0, 10), b.projects.join(", ")]),
				),
			);
		});
	}
	if (values.bucket !== undefined) {
		const d = detail(await store.read({ bucket: values.bucket }));
		return print(d, () => printDetail(`bucket ${values.bucket}`, d, true));
	}

	// Branch views are per project.
	const project = projectName(dir);
	const costs = await store.read({ project });
	if (values.branch !== undefined) {
		const d = detail(costs.filter((c) => c.branch === values.branch));
		return print(d, () => printDetail(values.branch, d, false));
	}
	const rows = byBranch(costs, readJsonl(join(dir, ".agent/verify.jsonl")));
	print(rows, () => {
		if (rows.length === 0) return console.log(`No sessions or verify runs recorded yet for ${project}.`);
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
	});
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
	main().catch((error) => {
		console.error(`agent-cost: ${error.message}`);
		process.exit(1);
	});
}
