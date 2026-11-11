// The cost ledger: where cost lines are stored, and what both the Pi extension
// and agent-cost need to know about them. Installed once per user
// (install.sh --user) and used from the kit checkout, so every directory, in a
// project or not, writes to the same ledger.
//
// Storage sits behind openStore(). Everything else reads and writes through the
// store it returns, so moving the ledger (to a server several machines report
// to, for example) means adding one store below and pointing AGENT_LEDGER at
// it. The extension and the report do not change.

import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

/**
 * One line of spend: the usage since the previous line from the same session.
 * Summing lines never double counts.
 *
 * @typedef {object} CostLine
 * @property {number} v              format version (2 added host, project and bucket)
 * @property {string} ts             ISO time the line was written
 * @property {string} tool           harness that spent it ("pi")
 * @property {string} [host]         machine name
 * @property {string} [project]      see projectName()
 * @property {string} session        harness session id
 * @property {string | null} [bucket] what the spend is for (a ticket id, a feature), null for none
 * @property {string} branch
 * @property {string} commit
 * @property {number} usd
 * @property {{input: number, output: number, cacheRead: number, cacheWrite: number}} tokens
 * @property {Record<string, {usd: number, tokens: number}>} models  keyed "provider/model"
 */

/**
 * Narrows a read. Every field is optional and they combine with AND. A store
 * must apply the query itself; a remote store would send it to the server.
 *
 * @typedef {object} CostQuery
 * @property {string} [project]
 * @property {string | null} [bucket]  null matches lines without a bucket
 * @property {string} [branch]
 */

/**
 * @typedef {object} CostStore
 * @property {() => string} describe                        where the lines live, for messages
 * @property {(line: CostLine) => Promise<void>} append
 * @property {(query?: CostQuery) => Promise<CostLine[]>} read  oldest first
 */

/**
 * The user's store, shared by every project. AGENT_LEDGER picks it:
 *
 *   unset            ~/.agent-kit/ledger.jsonl
 *   file:<path>      another JSONL file, e.g. one in a synced folder; a
 *                    relative path is relative to `root`
 *
 * Add new kinds (https:, a database) here.
 *
 * @param {string} root project root, for relative file: paths
 * @param {Record<string, string | undefined>} [env]
 * @returns {CostStore}
 */
export function openStore(root, env = process.env) {
	const home = env.HOME || homedir();
	const target = env.AGENT_LEDGER?.trim();
	if (!target) return jsonlStore(join(home, ".agent-kit/ledger.jsonl"));
	if (target.startsWith("file:")) return jsonlStore(resolve(root, target.slice(5).replace(/^~(?=\/|$)/, home)));
	throw new Error(`AGENT_LEDGER=${target}: no store for that; supported: file:<path>`);
}

/** @param {CostLine} line @param {CostQuery} [query] */
export function matches(line, query = {}) {
	if (query.project !== undefined && line.project !== query.project) return false;
	if (query.branch !== undefined && line.branch !== query.branch) return false;
	if (query.bucket !== undefined && (line.bucket ?? null) !== query.bucket) return false;
	return true;
}

/** @param {string} path @returns {CostStore} */
export function jsonlStore(path) {
	return {
		describe: () => path,
		async append(line) {
			mkdirSync(dirname(path), { recursive: true });
			appendFileSync(path, `${JSON.stringify(line)}\n`);
		},
		async read(query) {
			if (!existsSync(path)) return [];
			return readFileSync(path, "utf8")
				.split("\n")
				.filter((text) => text.trim())
				.flatMap((text) => {
					try {
						return [JSON.parse(text)];
					} catch {
						return []; // a line torn by a crash
					}
				})
				.filter((line) => matches(line, query));
		},
	};
}

/** Runs git synchronously in `cwd`; null if it fails or there is no repository. */
export function git(cwd, ...args) {
	try {
		return execFileSync("git", args, { cwd, encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] }).trim() || null;
	} catch {
		return null;
	}
}

/**
 * The directory spend is recorded against: the nearest one at or above `cwd`
 * that holds AGENTS.md, else the git top level, else `cwd` itself. Never null,
 * so a session in a scratch directory is recorded too.
 *
 * @param {string} cwd
 */
export function projectRoot(cwd) {
	for (let dir = resolve(cwd); ; dir = dirname(dir)) {
		if (existsSync(join(dir, "AGENTS.md"))) return dir;
		if (dirname(dir) === dir) break;
	}
	return git(cwd, "rev-parse", "--show-toplevel") ?? resolve(cwd);
}

/**
 * A name for the project: the origin remote as host/path
 * (gitlab.com/acs195/digitall), the same on every machine; without one, the
 * directory's path with ~ for the home directory (~/scratch/foo), so two
 * directories with the same name stay apart.
 *
 * @param {string} root
 * @param {Record<string, string | undefined>} [env]
 */
export function projectName(root, env = process.env) {
	const url = git(root, "remote", "get-url", "origin");
	if (url) return normalizeRemote(url);
	const home = env.HOME || homedir();
	const path = resolve(root);
	return path === home || path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
}

/** git@gitlab.com:a/b.git, https://gitlab.com/a/b.git and ssh://git@gitlab.com/a/b all become gitlab.com/a/b. */
export function normalizeRemote(url) {
	return url
		.replace(/^[a-z+]+:\/\//, "")
		.replace(/^[^@/]+@/, "")
		.replace(/^([^/:]+):(?!\d)/, "$1/")
		.replace(/\.git$/, "")
		.replace(/\/+$/, "");
}

/** A ticket id in a branch name, like PROJ-123 in feat/PROJ-123-login. */
export function bucketFromBranch(branch) {
	return branch.match(/(?:^|[/_-])([A-Z][A-Z0-9]+-\d+)(?=$|[/_-])/)?.[1] ?? null;
}

/**
 * Totals per bucket, most recently used first. Lines without a bucket are left out.
 *
 * @param {CostLine[]} lines
 */
export function bucketSummaries(lines) {
	/** @type {Map<string, {bucket: string, usd: number, sessions: Set<string>, projects: Set<string>, first: string, last: string}>} */
	const buckets = new Map();
	for (const line of lines) {
		if (!line.bucket) continue;
		let b = buckets.get(line.bucket);
		if (!b) {
			b = { bucket: line.bucket, usd: 0, sessions: new Set(), projects: new Set(), first: line.ts, last: line.ts };
			buckets.set(line.bucket, b);
		}
		b.usd += line.usd ?? 0;
		b.sessions.add(`${line.tool}:${line.session}`);
		if (line.project) b.projects.add(line.project);
		if (line.ts < b.first) b.first = line.ts;
		if (line.ts > b.last) b.last = line.ts;
	}
	return [...buckets.values()]
		.map((b) => ({ ...b, sessions: b.sessions.size, projects: [...b.projects] }))
		.sort((a, b) => b.last.localeCompare(a.last));
}
