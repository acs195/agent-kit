// Adds the ledger hook to Claude Code's user settings, or updates it:
//
//   node user/claude/settings.mjs <settings.json> <hook command>
//
// Every other setting stays as it is. Hooks are found again by the script's
// path, so rerunning (or moving the kit checkout) replaces them instead of
// adding a second copy. The first change keeps a copy of the original next to
// it, as settings.json.agent-kit.bak.

import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const EVENTS = ["Stop", "SubagentStop", "SessionEnd"];
const MARK = "/user/claude/ledger.mjs";

/** `settings` with exactly one ledger hook per event, running `command`. */
export function withLedgerHooks(settings, command) {
	const hooks = { ...(settings.hooks ?? {}) };
	for (const event of EVENTS) {
		const kept = (hooks[event] ?? [])
			.map((group) => ({ ...group, hooks: (group.hooks ?? []).filter((h) => !String(h.command ?? "").includes(MARK)) }))
			.filter((group) => group.hooks.length > 0);
		hooks[event] = [...kept, { hooks: [{ type: "command", command, timeout: 30 }] }];
	}
	return { ...settings, hooks };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
	const [file, command] = process.argv.slice(2);
	const before = existsSync(file) ? readFileSync(file, "utf8") : "{}";
	const after = `${JSON.stringify(withLedgerHooks(JSON.parse(before), command), null, 2)}\n`;
	if (after !== before) {
		if (existsSync(file) && !existsSync(`${file}.agent-kit.bak`)) copyFileSync(file, `${file}.agent-kit.bak`);
		writeFileSync(file, after);
	}
}
