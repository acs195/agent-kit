# agent-kit

A small, provider-agnostic kit for working with coding agents. It sets out how
work gets done, checks that it was actually done, and measures what it cost.

- **AGENTS.md** describes the development cycle, the definition of done, the
  verification rules and when an agent must stop and ask. Pi, Codex and most
  other agents read it directly; Claude Code reads it through a one-line
  `CLAUDE.md`.
- **`scripts/verify`** is the one command that decides "done". The pre-push hook
  runs it too, so skipped steps get caught whichever agent (or human) skipped them.
- **The ledger** records what each agent session spent in `.agent/costs.jsonl`,
  tagged with the branch, so cost adds up per feature. The Pi extension writes it.
- **`scripts/cost`** reports spend and verify results per branch.

AGENTS.md is guidance; the scripts and hooks are what enforce it. An agent can
ignore a paragraph, but it can't push past a failing hook without `--no-verify`.

## Install into a project

```bash
./install.sh ~/dev/my-project            # preset: typescript
./install.sh ~/dev/my-project --no-hooks # leave core.hooksPath alone
```

Then fill in the Project section of `AGENTS.md`, set the `STEPS` in
`scripts/verify` until it passes, and start Pi in the project once, accepting
project trust so `.pi/extensions/ledger.ts` loads.

Rerun `install.sh` to update. It always overwrites the kit-managed files and
never touches the files the project owns:

| Kit-managed (overwritten) | Project-owned (created once) |
|---|---|
| `scripts/lib/verify-runner.sh`, `scripts/lib/cost.mjs`, `scripts/cost` | `AGENTS.md` |
| `.githooks/pre-push` | `CLAUDE.md` |
| `.pi/extensions/ledger.ts` | `scripts/verify` (its `STEPS`) |

It also adds `.agent/` to `.gitignore`: the ledger and verify logs stay local
to the machine.

## Day to day

```bash
scripts/verify                 # verify: PASS (types ok 2s, test ok 1s) on feat/x@a1b2c3d
scripts/cost                   # spend, sessions and verify pass/runs per branch
scripts/cost --branch feat/x   # one branch, split by model and by session
```

Inside Pi, `/cost` shows the current session's spend and the branch total.

## How the ledger counts

Each line in `.agent/costs.jsonl` is a delta: the usage since that session's
previous line, tagged with the branch checked out at the time. Lines are
written whenever Pi settles after a prompt and when the session ends. As a result:

- summing lines never double counts;
- a session that switches branches splits its cost between them;
- resuming or forking a session counts only the new turns, not the copied history;
- a crash loses at most the turn in progress.

Usage outside assistant messages counts too: tools that call models,
compaction summaries and cache warming.

## Layout

```
kit/              files install.sh copies into a project
presets/          scripts/verify templates, one per stack (typescript for now)
examples/         a project with the kit installed
tests/            tests for the kit, including Pi end to end with a fake provider
scripts/verify    the kit's own verify
```

## Not yet

- A Python preset and example.
- A Claude Code and Codex adapter that writes the same ledger from their
  session logs.
- A CI template that runs `scripts/verify`.
