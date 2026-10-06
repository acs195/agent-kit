import assert from "node:assert/strict";
import { test } from "node:test";
import { collect } from "../kit/.pi/extensions/ledger.ts";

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
