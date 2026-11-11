// End to end against the installed Pi, with a fake provider: no network, no cost.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";

const kit = join(import.meta.dirname, "..");
const skip = spawnSync("pi", ["--version"]).status !== 0 && "pi not installed";

// install.sh --user into a throwaway home; Pi loads the stub it writes there.
// --no-extensions keeps a real ~/.pi/agent/extensions out of the run.
const home = mkdtempSync(join(tmpdir(), "agent-kit-pi-home-"));
if (!skip) execFileSync(join(kit, "install.sh"), ["--user"], { env: { ...process.env, HOME: home } });
const stub = join(home, ".pi/agent/extensions/agent-kit-ledger.ts");

/** A git repo with the kit installed, or with `git: false` a bare directory. */
function project({ git = true } = {}): string {
	const dir = mkdtempSync(join(tmpdir(), "agent-kit-pi-"));
	if (git) {
		execFileSync("git", ["init", "-q", "-b", "main", dir]);
		execFileSync(join(kit, "install.sh"), [dir]);
	}
	return dir;
}

const piArgs = (dir: string) => [
	"--approve", "--offline", "--no-skills", "--no-extensions", "--session-dir", join(dir, ".sessions"),
	"-e", join(kit, "tests/fixtures/fake-provider.ts"), "-e", stub, "--model", "fake/m1",
];

/** Each test's ledger lives in its own directory, never in the real home. */
const ledgerEnv = (dir: string) => ({ AGENT_LEDGER: `file:${join(dir, ".ledger.jsonl")}` });

/** One prompt in print mode (no UI). */
function print(dir: string, args: string[], env: Record<string, string> = {}) {
	const run = spawnSync("pi", ["-p", ...piArgs(dir), ...args], {
		cwd: dir,
		encoding: "utf8",
		timeout: 60_000,
		stdio: ["ignore", "pipe", "pipe"],
		env: { ...process.env, FAKE_COST: "0.25", AGENT_BUCKET: "", ...ledgerEnv(dir), ...env },
	});
	assert.equal(run.status, 0, run.stderr);
}

const ledger = (dir: string) =>
	readFileSync(join(dir, ".ledger.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));

const sessionId = (dir: string, index = 0) => readdirSync(join(dir, ".sessions")).sort()[index].replace(/^.*_|\.jsonl$/g, "");

test("ledger records each turn once across resume, fork and a branch switch", { skip }, () => {
	const dir = project();
	print(dir, ["first"]);
	const id = sessionId(dir);
	execFileSync("git", ["-C", dir, "switch", "-q", "-c", "feat/x"]);
	print(dir, ["--session", id, "resumed"]);
	print(dir, ["--fork", id, "forked"]);

	const lines = ledger(dir);
	assert.deepEqual(lines.map((l) => [l.branch, l.usd]), [["main", 0.25], ["feat/x", 0.25], ["feat/x", 0.25]]);
	assert.equal(lines[0].session, lines[1].session);
	assert.notEqual(lines[1].session, lines[2].session);
	assert.deepEqual(lines[0].models, { "fake/m1": { usd: 0.25, tokens: 110 } });
	assert.equal(lines[0].v, 2);
	assert.ok(lines[0].host && lines[0].project);
});

test("bucket from --bucket, kept on resume; AGENT_BUCKET=none; guessed from the branch without a UI", { skip }, () => {
	const dir = project();
	print(dir, ["--bucket", "PROJ-1", "one"]);
	print(dir, ["--session", sessionId(dir), "resumed without a flag"]);
	print(dir, ["unbucketed"], { AGENT_BUCKET: "none" });
	execFileSync("git", ["-C", dir, "switch", "-q", "-c", "feat/PROJ-2-login"]);
	print(dir, ["guessed"]);
	assert.deepEqual(ledger(dir).map((l) => l.bucket), ["PROJ-1", "PROJ-1", null, "PROJ-2"]);

	const report = execFileSync(join(home, ".local/bin/agent-cost"), ["--bucket", "PROJ-1", "--json"], {
		encoding: "utf8",
		cwd: dir,
		env: { ...process.env, ...ledgerEnv(dir) },
	});
	const detail = JSON.parse(report);
	assert.equal(detail.usd, 0.5);
	assert.equal(detail.sessions.length, 1);
});

test("with a UI, the picker opens on the first prompt and a new bucket can be typed", { skip }, async () => {
	const dir = project();
	print(dir, ["--bucket", "OLD-1", "earlier work"]);

	const pi = spawn("pi", ["--mode", "rpc", ...piArgs(dir)], {
		cwd: dir,
		stdio: ["pipe", "pipe", "ignore"],
		env: { ...process.env, FAKE_COST: "0.25", AGENT_BUCKET: "", ...ledgerEnv(dir) },
	});
	const send = (record: object) => pi.stdin.write(`${JSON.stringify(record)}\n`);
	const shown: string[][] = [];
	const done = new Promise<void>((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error("timed out waiting for the agent")), 30_000);
		createInterface({ input: pi.stdout }).on("line", (text) => {
			const record = JSON.parse(text);
			if (record.type === "extension_ui_request" && record.method === "select") {
				shown.push(record.options);
				send({ type: "extension_ui_response", id: record.id, value: "new…" });
			} else if (record.type === "extension_ui_request" && record.method === "input") {
				send({ type: "extension_ui_response", id: record.id, value: "PROJ-7" });
			} else if (record.type === "agent_end") {
				clearTimeout(timer);
				resolve();
			}
		});
	});
	send({ type: "prompt", message: "hello" });
	await done;
	pi.stdin.end();
	await new Promise((resolve) => pi.on("exit", resolve));

	assert.equal(shown.length, 1);
	const today = new Date().toISOString().slice(0, 10);
	assert.deepEqual(shown[0], [`OLD-1  (suggested, $0.25 · 1 session · ${today})`, "new…", "none"]);
	assert.deepEqual(ledger(dir).map((l) => l.bucket), ["OLD-1", "PROJ-7"]);
});

test("records spend in a plain directory, outside any git repository or project", { skip }, () => {
	const dir = project({ git: false });
	const sub = join(dir, "notes");
	mkdirSync(sub);
	print(sub, ["--bucket", "idea", "hello"]);
	const [line] = ledger(sub);
	assert.deepEqual([line.project, line.branch, line.commit, line.bucket, line.usd], [sub, "-", "-", "idea", 0.25]);

	const report = execFileSync(join(home, ".local/bin/agent-cost"), ["--projects", "--json"], {
		encoding: "utf8",
		cwd: sub,
		env: { ...process.env, ...ledgerEnv(sub) },
	});
	assert.deepEqual(JSON.parse(report).map((r: { project: string; usd: number }) => [r.project, r.usd]), [[sub, 0.25]]);
});
