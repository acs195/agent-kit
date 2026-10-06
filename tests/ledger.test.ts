import assert from "node:assert/strict";
import { test } from "node:test";
import { collect, parseBucket, pickerOptions, storedBucket } from "../kit/.pi/extensions/ledger.ts";

const usage = (usd: number, input = 100, output = 10) => ({
	input,
	output,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: input + output,
	cost: { total: usd },
});

const assistant = (id: string, usd: number) => ({
	id,
	type: "message",
	message: { role: "assistant", provider: "anthropic", model: "claude-opus-5-5", usage: usage(usd) },
});

test("sums usage per model and skips entries without usage", () => {
	const entries = [{ id: "u1", type: "message", message: { role: "user" } }, assistant("a1", 0.5), assistant("a2", 0.25)];
	const delta = collect(entries, new Set());
	assert.equal(delta?.usd, 0.75);
	assert.equal(delta?.tokens.input, 200);
	assert.deepEqual(delta?.models, { "anthropic/claude-opus-5-5": { usd: 0.75, tokens: 220 } });
});

test("counts each entry once across flushes", () => {
	const seen = new Set<string>();
	const entries = [assistant("a1", 0.5)];
	assert.equal(collect(entries, seen)?.usd, 0.5);
	assert.equal(collect(entries, seen), null);
	entries.push(assistant("a2", 0.1));
	assert.equal(collect(entries, seen)?.usd, 0.1);
});

test("skips history a resumed or forked session already had", () => {
	const seen = new Set(["a1"]);
	assert.equal(collect([assistant("a1", 0.5), assistant("a2", 0.2)], seen)?.usd, 0.2);
});

test("includes usage outside assistant messages: tool nesting, compaction, cache warming", () => {
	const entries = [
		{ id: "t1", type: "message", message: { role: "toolResult", usage: usage(0.05) } },
		{ id: "c1", type: "compaction", usage: usage(0.02) },
		{ id: "w1", type: "usage", provider: "anthropic", model: "claude-opus-5-5", usage: usage(0.01) },
	];
	const delta = collect(entries, new Set());
	assert.ok(Math.abs((delta?.usd ?? 0) - 0.08) < 1e-9);
	assert.deepEqual(Object.keys(delta?.models ?? {}).sort(), ["anthropic/claude-opus-5-5", "compaction", "message"]);
});

test("reads the latest bucket stored in the session, null meaning none", () => {
	const entry = (id: string, data: unknown) => ({ id, type: "custom", customType: "agent-kit.bucket", data });
	assert.equal(storedBucket([assistant("a1", 1)]), undefined);
	assert.equal(storedBucket([entry("b1", { bucket: "A-1" }), assistant("a1", 1)]), "A-1");
	assert.equal(storedBucket([entry("b1", { bucket: "A-1" }), entry("b2", { bucket: null })]), null);
});

test('"none" and blank mean no bucket', () => {
	assert.equal(parseBucket("none"), null);
	assert.equal(parseBucket("  "), null);
	assert.equal(parseBucket(" PROJ-1 "), "PROJ-1");
});

test("the picker puts the suggestion first, then recent buckets, then new and none", () => {
	const summaries = [
		{ bucket: "B-2", usd: 1.5, sessions: 2, projects: [], first: "2026-10-01", last: "2026-10-05T10:00:00Z" },
		{ bucket: "A-1", usd: 4.1, sessions: 1, projects: [], first: "2026-10-01", last: "2026-10-04T10:00:00Z" },
	];
	const { labels, value } = pickerOptions(summaries, "A-1");
	assert.deepEqual(labels, [
		"A-1  (suggested, $4.10 · 1 session · 2026-10-04)",
		"B-2  $1.50 · 2 sessions · 2026-10-05",
		"new…",
		"none",
	]);
	assert.deepEqual(labels.map((l) => value.get(l)), ["A-1", "B-2", "new…", null]);
	assert.equal(pickerOptions([], "Z-9").labels[0], "Z-9  (suggested, new)");
	assert.deepEqual(pickerOptions([], null).labels, ["new…", "none"]);
});
