// A model provider for end-to-end tests: no network, no cost, exact usage.
// Every request answers "ok" and reports FAKE_COST dollars (default 0.25).

import {
	type Api,
	type AssistantMessage,
	type AssistantMessageEventStream,
	createAssistantMessageEventStream,
	type Model,
} from "@earendil-works/pi-ai/compat";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

function stream(model: Model<Api>): AssistantMessageEventStream {
	const out = createAssistantMessageEventStream();
	const cost = Number(process.env.FAKE_COST ?? 0.25);
	const message: AssistantMessage = {
		role: "assistant",
		content: [],
		api: model.api,
		provider: model.provider,
		model: model.id,
		usage: {
			input: 100,
			output: 10,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 110,
			cost: { input: cost, output: 0, cacheRead: 0, cacheWrite: 0, total: cost },
		},
		stopReason: "stop",
		timestamp: Date.now(),
	};
	setTimeout(() => {
		const text = "ok";
		out.push({ type: "start", partial: message });
		message.content.push({ type: "text", text });
		out.push({ type: "text_start", contentIndex: 0, partial: message });
		out.push({ type: "text_delta", contentIndex: 0, delta: text, partial: message });
		out.push({ type: "text_end", contentIndex: 0, content: text, partial: message });
		out.push({ type: "done", reason: "stop", message });
		out.end();
	}, 0);
	return out;
}

export default function (pi: ExtensionAPI) {
	pi.registerProvider("fake", {
		baseUrl: "http://127.0.0.1:9",
		apiKey: "fake-key",
		api: "fake-scripted",
		models: [
			{
				id: "m1",
				name: "Fake m1",
				reasoning: false,
				input: ["text"],
				cost: { input: 0.1, output: 0.2, cacheRead: 0, cacheWrite: 0 },
				contextWindow: 100_000,
				maxTokens: 4_096,
			},
		],
		streamSimple: stream,
	});
}
