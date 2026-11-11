import assert from "node:assert/strict";
import { test } from "node:test";
// @ts-expect-error plain ESM without type declarations
import { byBranch, byProject, detail } from "../user/lib/cost.mjs";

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

test("totals spend and sessions per project, most recent first", () => {
	const rows = byProject([
		{ ...cost("main", "s1", 1, "2026-10-01T10:00:00Z"), project: "gitlab.com/you/app" },
		{ ...cost("-", "s2", 0.5, "2026-10-03T10:00:00Z"), project: "~/scratch/foo" },
		{ ...cost("feat/a", "s3", 2, "2026-10-02T10:00:00Z"), project: "gitlab.com/you/app" },
	]);
	assert.deepEqual(rows.map((r: { project: string; usd: number; sessions: number }) => [r.project, r.usd, r.sessions]), [
		["~/scratch/foo", 0.5, 1],
		["gitlab.com/you/app", 3, 2],
	]);
});

test("splits lines by model and by session, oldest session first", () => {
	const d = detail([cost("feat/b", "s2", 0.5, "2026-10-01T12:00:00Z"), cost("feat/a", "s1", 1, "2026-10-01T10:00:00Z"), cost("feat/b", "s1", 0.25, "2026-10-01T13:00:00Z")]);
	assert.equal(d.usd, 1.75);
	assert.equal(d.models[0].usd, 1.75);
	assert.deepEqual(d.sessions.map((s: { session: string; branches: string[] }) => [s.session, s.branches]), [["pi:s1", ["feat/a", "feat/b"]], ["pi:s2", ["feat/b"]]]);
});
