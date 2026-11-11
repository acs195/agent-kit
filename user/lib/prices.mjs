// Anthropic API list prices, to turn the token counts in Claude Code
// transcripts into dollars (Pi reports its own cost; Claude Code does not).
//
// Source: https://platform.claude.com/docs/en/about-claude/pricing, taken
// 2026-11-11. First-party API rates; Bedrock and Vertex price differently. On a
// Claude subscription the figures are what the same usage would cost on the API.

export const PRICES_AS_OF = "2026-11-11";

// USD per million tokens: input, output, cache read. Cache writes are 1.25x
// input for the 5-minute cache and 2x for the 1-hour one on every model.
const table = {
	"claude-fable-5-2": [8, 40, 0.2],
	"claude-mythos-5-2": [8, 40, 0.2],
	"claude-fable-5-1": [10, 50, 0.25],
	"claude-mythos-5-1": [10, 50, 0.25],
	"claude-fable-5": [10, 50, 1],
	"claude-mythos-5": [10, 50, 1],
	"claude-opus-5-5": [4, 20, 0.2],
	"claude-opus-5": [5, 25, 0.5],
	"claude-opus-4-8": [5, 25, 0.5],
	"claude-opus-4-7": [5, 25, 0.5],
	"claude-opus-4-6": [5, 25, 0.5],
	"claude-opus-4-5": [5, 25, 0.5],
	"claude-opus-4-1": [15, 75, 1.5],
	"claude-opus-4": [15, 75, 1.5],
	"claude-sonnet-5-5": [2, 10, 0.1],
	"claude-sonnet-5": [2, 10, 0.2],
	"claude-sonnet-4-6": [3, 15, 0.3],
	"claude-sonnet-4-5": [3, 15, 0.3],
	"claude-sonnet-4": [3, 15, 0.3],
	"claude-haiku-5-5": [0.1, 0.5, 0.01],
	"claude-haiku-4-5": [1, 5, 0.1],
};

// Claude Haiku 5.5 bills the whole request at these when its prompt (input,
// cache reads and cache writes together) is over 100,000 tokens.
const haikuLong = { threshold: 100_000, prices: [0.5, 2.5, 0.05] };

// Fast mode: input and output; cache rates keep their multipliers on the fast input price.
const fast = {
	"claude-fable-5-2": [16, 80],
	"claude-mythos-5-2": [16, 80],
	"claude-opus-5-5": [8, 40],
	"claude-opus-5": [10, 50],
	"claude-opus-4-8": [10, 50],
};

// inference_geo "us" costs 1.1x on Claude 4.6 and later, not on these older ones.
const beforeUsOnlyPricing = /^claude-(opus|sonnet)-4(-[0-5])?$|^claude-haiku-4-5$/;
const WEB_SEARCH_USD = 10 / 1000;

/** claude-haiku-4-5-20251001, us.anthropic.claude-opus-5-5 and claude-opus-5-5[1m] all become the table's id. */
export function modelId(model) {
	return String(model)
		.replace(/^.*?anthropic\./, "")
		.replace(/\[.*\]$/, "")
		.replace(/[@-]\d{8}$/, "")
		.replace(/-v\d+(:\d+)?$/, "");
}

/**
 * Dollars for one API response's `usage`, or null when the model is not in
 * the table.
 *
 * @param {string} model
 * @param {Record<string, any>} usage the Messages API usage object
 */
export function priceUsage(model, usage) {
	const id = modelId(model);
	const base = table[id];
	if (!base) return null;
	const input = usage.input_tokens ?? 0;
	const output = usage.output_tokens ?? 0;
	const read = usage.cache_read_input_tokens ?? 0;
	const written = usage.cache_creation_input_tokens ?? 0;
	const write1h = usage.cache_creation?.ephemeral_1h_input_tokens ?? 0;
	const write5m = usage.cache_creation ? (usage.cache_creation.ephemeral_5m_input_tokens ?? 0) : written;

	let [inUsd, outUsd, readUsd] = base;
	if (id === "claude-haiku-5-5" && input + read + written > haikuLong.threshold) [inUsd, outUsd, readUsd] = haikuLong.prices;
	if (usage.speed === "fast" && fast[id]) {
		const readMultiplier = readUsd / inUsd;
		[inUsd, outUsd] = fast[id];
		readUsd = inUsd * readMultiplier;
	}
	let usd = (input * inUsd + output * outUsd + read * readUsd + write5m * inUsd * 1.25 + write1h * inUsd * 2) / 1e6;
	if (usage.inference_geo === "us" && !beforeUsOnlyPricing.test(id)) usd *= 1.1;
	return usd + (usage.server_tool_use?.web_search_requests ?? 0) * WEB_SEARCH_USD;
}
