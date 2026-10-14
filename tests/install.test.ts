import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const kit = join(import.meta.dirname, "..");

function project(): string {
	const dir = mkdtempSync(join(tmpdir(), "agent-kit-"));
	execFileSync("git", ["init", "-q", "-b", "main", dir]);
	return dir;
}

test("installs the kit, keeps project files on update, records verify results", () => {
	const dir = project();
	execFileSync(join(kit, "install.sh"), [dir]);
	for (const f of ["AGENTS.md", "CLAUDE.md", "scripts/verify", "scripts/cost", ".githooks/pre-push", ".pi/extensions/ledger.ts"]) {
		assert.ok(existsSync(join(dir, f)), f);
	}
	assert.equal(execFileSync("git", ["-C", dir, "config", "core.hooksPath"], { encoding: "utf8" }).trim(), ".githooks");

	writeFileSync(join(dir, "AGENTS.md"), "# mine\n");
	writeFileSync(join(dir, "scripts/verify"), '#!/usr/bin/env bash\nSTEPS=("ok|true" "bad|echo broken; false")\nsource "$(dirname "$0")/lib/verify-runner.sh"\n');
	execFileSync(join(kit, "install.sh"), [dir]);
	assert.equal(readFileSync(join(dir, "AGENTS.md"), "utf8"), "# mine\n");
	assert.equal(readFileSync(join(dir, ".gitignore"), "utf8").match(/^\.agent\/$/gm)?.length, 1);

	const run = spawnSync(join(dir, "scripts/verify"), { encoding: "utf8" });
	assert.equal(run.status, 1);
	assert.match(run.stdout, /verify: FAIL \(ok ok \d+s, bad FAIL \d+s\) on main@-/);
	assert.match(run.stdout, /broken/);
	const record = JSON.parse(readFileSync(join(dir, ".agent/verify.jsonl"), "utf8"));
	assert.deepEqual([record.branch, record.ok, record.failed], ["main", false, ["bad"]]);
});

test("picks the CI config from the origin remote, or from --ci", () => {
	const github = project();
	execFileSync("git", ["-C", github, "remote", "add", "origin", "git@github.com:you/app.git"]);
	execFileSync(join(kit, "install.sh"), [github]);
	assert.match(readFileSync(join(github, ".github/workflows/verify.yml"), "utf8"), /run: scripts\/verify/);
	assert.ok(!existsSync(join(github, ".gitlab-ci.yml")));

	const gitlab = project();
	execFileSync("git", ["-C", gitlab, "remote", "add", "origin", "https://gitlab.example.com/you/app.git"]);
	execFileSync(join(kit, "install.sh"), [gitlab]);
	assert.match(readFileSync(join(gitlab, ".gitlab-ci.yml"), "utf8"), /- scripts\/verify/);

	const none = project();
	execFileSync("git", ["-C", none, "remote", "add", "origin", "git@github.com:you/app.git"]);
	execFileSync(join(kit, "install.sh"), [none, "--ci", "none"]);
	assert.ok(!existsSync(join(none, ".github")));

	const bare = project();
	execFileSync(join(kit, "install.sh"), [bare]);
	assert.ok(!existsSync(join(bare, ".github")) && !existsSync(join(bare, ".gitlab-ci.yml")));

	assert.notEqual(spawnSync(join(kit, "install.sh"), [bare, "--ci", "jenkins"]).status, 0);
});

test("keeps an existing CI config and says when it lacks scripts/verify", () => {
	const dir = project();
	writeFileSync(join(dir, ".gitlab-ci.yml"), "build:\n  script: make\n");
	const out = execFileSync(join(kit, "install.sh"), [dir, "--ci", "gitlab"], { encoding: "utf8" });
	assert.equal(readFileSync(join(dir, ".gitlab-ci.yml"), "utf8"), "build:\n  script: make\n");
	assert.match(out, /kept {5}\.gitlab-ci\.yml \(add a job that runs scripts\/verify/);
});

test("refuses a directory that is not a git repository", () => {
	const dir = mkdtempSync(join(tmpdir(), "agent-kit-"));
	assert.notEqual(spawnSync(join(kit, "install.sh"), [dir]).status, 0);
});
