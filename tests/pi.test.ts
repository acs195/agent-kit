// End to end against the installed Pi, with a fake provider: no network, no cost.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const kit = join(import.meta.dirname, "..");
const hasPi = spawnSync("pi", ["--version"]).status === 0;

test("ledger records each turn once across resume, fork and a branch switch", { skip: !hasPi && "pi not installed" }, () => {
	const dir = mkdtempSync(join(tmpdir(), "agent-kit-pi-"));
	execFileSync("git", ["init", "-q", "-b", "main", dir]);
	execFileSync(join(kit, "install.sh"), [dir]);
	const pi = (...args: string[]) => {
		const run = spawnSync(
			"pi",
			["-p", "--approve", "--offline", "--no-skills", "--session-dir", join(dir, ".sessions"),
				"-e", join(kit, "tests/fixtures/fake-provider.ts"), "--model", "fake/m1", ...args],
			{ cwd: dir, encoding: "utf8", timeout: 60_000, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, FAKE_COST: "0.25" } },
		);
		assert.equal(run.status, 0, run.stderr);
	};

	pi("first");
	const id = readdirSync(join(dir, ".sessions"))[0].replace(/^.*_|\.jsonl$/g, "");
	execFileSync("git", ["-C", dir, "switch", "-q", "-c", "feat/x"]);
	pi("--session", id, "resumed");
	pi("--fork", id, "forked");

	const lines = readFileSync(join(dir, ".agent/costs.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
	assert.deepEqual(lines.map((l) => [l.branch, l.usd]), [["main", 0.25], ["feat/x", 0.25], ["feat/x", 0.25]]);
	assert.equal(lines[0].session, lines[1].session);
	assert.notEqual(lines[1].session, lines[2].session);
	assert.deepEqual(lines[0].models, { "fake/m1": { usd: 0.25, tokens: 110 } });
});
