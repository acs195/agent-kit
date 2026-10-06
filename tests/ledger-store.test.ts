import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
// @ts-expect-error plain ESM without type declarations
import { bucketFromBranch, bucketSummaries, normalizeRemote, openStore } from "../kit/scripts/lib/ledger.mjs";

const line = (over: Record<string, unknown>) => ({
	v: 2, ts: "2026-10-01T10:00:00Z", tool: "pi", host: "h", project: "p", session: "s1", bucket: null,
	branch: "main", commit: "-", usd: 1, tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, models: {},
	...over,
});

test("the default store is .agent/costs.jsonl and reads back what it appends, filtered", async () => {
	const root = mkdtempSync(join(tmpdir(), "agent-kit-store-"));
	const store = openStore(root, {});
	assert.equal(store.describe(), join(root, ".agent/costs.jsonl"));
	assert.deepEqual(await store.read(), []);
	await store.append(line({ bucket: "A-1" }));
	await store.append(line({ bucket: null, branch: "feat/x" }));
	await store.append(line({ bucket: "A-1", project: "q" }));
	assert.equal((await store.read()).length, 3);
	assert.equal((await store.read({ bucket: "A-1" })).length, 2);
	assert.equal((await store.read({ bucket: null })).length, 1);
	assert.equal((await store.read({ bucket: "A-1", project: "p" })).length, 1);
	assert.equal((await store.read({ branch: "feat/x" }))[0].bucket, null);
});

test("AGENT_LEDGER=file: shares one file; an unknown kind is an error, not a silent fallback", () => {
	const root = mkdtempSync(join(tmpdir(), "agent-kit-store-"));
	assert.equal(openStore(root, { AGENT_LEDGER: "file:shared/costs.jsonl" }).describe(), join(root, "shared/costs.jsonl"));
	assert.equal(openStore(root, { AGENT_LEDGER: "file:/var/x.jsonl" }).describe(), "/var/x.jsonl");
	assert.throws(() => openStore(root, { AGENT_LEDGER: "https://costs.example" }), /no store for that/);
});

test("finds a ticket id in a branch name", () => {
	assert.equal(bucketFromBranch("feat/PROJ-123-login"), "PROJ-123");
	assert.equal(bucketFromBranch("PROJ-9"), "PROJ-9");
	assert.equal(bucketFromBranch("fix/ab2-7_typo"), null);
	assert.equal(bucketFromBranch("feat/login"), null);
	assert.equal(bucketFromBranch("main"), null);
});

test("names a project the same way whatever the remote URL looks like", () => {
	for (const url of ["git@gitlab.com:acs195/digitall.git", "https://gitlab.com/acs195/digitall.git", "ssh://git@gitlab.com/acs195/digitall"]) {
		assert.equal(normalizeRemote(url), "gitlab.com/acs195/digitall", url);
	}
});

test("summarizes buckets, most recent first, ignoring unbucketed spend", () => {
	const rows = bucketSummaries([
		line({ bucket: "A-1", session: "s1", ts: "2026-10-01T10:00:00Z" }),
		line({ bucket: "A-1", session: "s2", ts: "2026-10-03T10:00:00Z", project: "q" }),
		line({ bucket: "B-2", session: "s3", ts: "2026-10-02T10:00:00Z" }),
		line({ bucket: null, session: "s4", ts: "2026-10-04T10:00:00Z" }),
	]);
	assert.deepEqual(rows.map((r: { bucket: string; usd: number; sessions: number; projects: string[] }) => [r.bucket, r.usd, r.sessions, r.projects]), [
		["A-1", 2, 2, ["p", "q"]],
		["B-2", 1, 1, ["p"]],
	]);
});
