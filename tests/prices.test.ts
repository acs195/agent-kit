import assert from "node:assert/strict";
import { test } from "node:test";
// @ts-expect-error plain ESM without type declarations
import { modelId, priceUsage } from "../user/lib/prices.mjs";

const M = 1_000_000;
const close = (actual: number | null, expected: number) => assert.ok(actual !== null && Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);

test("normalizes dated, Bedrock and context-suffixed model ids", () => {
	assert.equal(modelId("claude-haiku-4-5-20251001"), "claude-haiku-4-5");
	assert.equal(modelId("us.anthropic.claude-opus-5-5"), "claude-opus-5-5");
	assert.equal(modelId("claude-opus-5-5[1m]"), "claude-opus-5-5");
	assert.equal(modelId("claude-opus-4-5@20251101"), "claude-opus-4-5");
});

test("prices input, output, cache reads and both cache write durations", () => {
	// Opus 5.5: $4 in, $20 out, $0.20 read, writes 1.25x / 2x input.
	close(priceUsage("claude-opus-5-5", { input_tokens: M, output_tokens: M }), 24);
	close(priceUsage("claude-opus-5-5", { cache_read_input_tokens: M }), 0.2);
	close(
		priceUsage("claude-opus-5-5", {
			cache_creation_input_tokens: 2 * M,
			cache_creation: { ephemeral_5m_input_tokens: M, ephemeral_1h_input_tokens: M },
		}),
		5 + 8,
	);
	// Without the breakdown, writes count as 5-minute ones.
	close(priceUsage("claude-sonnet-4-6", { cache_creation_input_tokens: M }), 3.75);
});

test("fast mode, US-only inference, web search and long Haiku 5.5 prompts", () => {
	close(priceUsage("claude-opus-5-5", { input_tokens: M, output_tokens: M, cache_read_input_tokens: M, speed: "fast" }), 8 + 40 + 0.4);
	close(priceUsage("claude-opus-5-5", { input_tokens: M, inference_geo: "us" }), 4.4);
	close(priceUsage("claude-sonnet-4-5", { input_tokens: M, inference_geo: "us" }), 3);
	close(priceUsage("claude-opus-5-5", { server_tool_use: { web_search_requests: 3 } }), 0.03);
	close(priceUsage("claude-haiku-5-5", { input_tokens: 50_000, output_tokens: 1000 }), (50_000 * 0.1 + 1000 * 0.5) / M);
	close(priceUsage("claude-haiku-5-5", { input_tokens: 10, cache_read_input_tokens: 100_000, output_tokens: 1000 }), (10 * 0.5 + 100_000 * 0.05 + 1000 * 2.5) / M);
});

test("an unknown model has no price", () => {
	assert.equal(priceUsage("gpt-9", { input_tokens: 1 }), null);
});
