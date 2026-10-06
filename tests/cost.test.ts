import assert from "node:assert/strict";
import { test } from "node:test";
// @ts-expect-error plain ESM without type declarations
import { branchDetail, byBranch } from "../kit/scripts/lib/cost.mjs";

const cost = (branch: string, session: string, usd: number, ts: string) => ({
	v: 1, ts, tool: "pi", session, branch, usd,
	tokens: { input: 1000, output: 100, cacheRead: 0, cacheWrite: 0 },
	models: { "anthropic/claude-opus-5-5": { usd, tokens: 1100 } },
});

test("groups spend, sessions and verify runs by branch, newest first", () => {
	const rows = byBranch(
		[cost("feat/a", "s1", 1, "2026-10-01T10:00:00Z"), cost("feat/a", "s1", 0.5, "2026-10-01T11:00:00Z"), cost("feat/b", "s2", 2, "2026-10-02T10:00:00Z")],
		[{ branch: "feat/a", ok: false, ts: "2026-10-01T10:30:00Z" }, { branch: "feat/a", ok: true, ts: "2026-10-01T10:40:00Z" }],
	);
	assert.deepEqual(rows.map((r: { branch: string }) => r.branch), ["feat/b", "feat/a"]);
	const a = rows[1];
	assert.equal(a.usd, 1.5);
	assert.equal(a.sessions, 1);
	assert.equal(a.tokens, 2200);
	assert.equal(`${a.verifyPasses}/${a.verifyRuns}`, "1/2");
});

test("splits one branch by model and session", () => {
	const detail = branchDetail([cost("feat/a", "s1", 1, "2026-10-01T10:00:00Z"), cost("feat/a", "s2", 0.5, "2026-10-01T12:00:00Z"), cost("main", "s3", 9, "2026-10-01T12:00:00Z")], "feat/a");
	assert.equal(detail.models[0].usd, 1.5);
	assert.equal(detail.sessions.length, 2);
});
