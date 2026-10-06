# agent-kit

A small, provider-agnostic kit for working with coding agents. It sets out how
work gets done, checks that it was actually done, and measures what it cost.

- **AGENTS.md** describes the development cycle, the definition of done, the
  verification rules and when an agent must stop and ask. Pi, Codex and most
  other agents read it directly; Claude Code reads it through a one-line
  `CLAUDE.md`.
- **`scripts/verify`** is the one command that decides "done". The pre-push hook
  runs it too, so skipped steps get caught whichever agent (or human) skipped them.
- **The ledger** records what each agent session spent, tagged with a **cost
  bucket** (a ticket id, a feature) and the branch, so cost adds up per feature
  across sessions. The Pi extension writes it.
- **`scripts/cost`** reports spend per bucket or per branch, with verify results.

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
| `scripts/lib/` (verify runner, cost report, ledger store), `scripts/cost` | `AGENTS.md` |
| `.githooks/pre-push` | `CLAUDE.md` |
| `.pi/extensions/ledger.ts` | `scripts/verify` (its `STEPS`) |

It also adds `.agent/` to `.gitignore`: by default the ledger and verify logs
stay local to the machine (see [Where the ledger lives](#where-the-ledger-lives)).

## Day to day

```bash
scripts/verify                 # verify: PASS (types ok 2s, test ok 1s) on feat/x@a1b2c3d
scripts/cost                   # spend, sessions and verify pass/runs per branch
scripts/cost --branch feat/x   # one branch, split by model and by session
scripts/cost --buckets         # every bucket: total, sessions, first and last use
scripts/cost --bucket PROJ-123 # its sessions: start date, cost, project, branch
```

Add `--json` to any of them for machine-readable output.

## Cost buckets

A bucket is what a session's spend is for, usually a ticket id. A feature that
takes five sessions over three days is one bucket, and `--bucket` totals it.

When you send the first prompt of a session, Pi asks:

```
Cost bucket for this session
> PROJ-123  (suggested, $4.10 · 3 sessions · 2026-10-04)
  PROJ-118  $1.25 · 1 session · 2026-10-02
  new…
  none
```

The suggestion is the bucket last used on this branch, or else a ticket id in
the branch name (`feat/PROJ-123-login`). Press Enter to accept it. The choice is
stored in the session, so resuming does not ask again.

- `/bucket` (or `/bucket PROJ-9`, `/bucket none`) switches buckets mid-session.
  The spend before the switch stays with the old one.
- `pi --bucket PROJ-9` or `AGENT_BUCKET=PROJ-9` skips the question.
- Without a UI (`pi -p`, scripts) Pi never asks: it uses the flag, the
  variable, or the suggestion.
- `/cost` shows the session's spend and its bucket's and branch's totals.

The picker opens on the first prompt rather than at startup because Pi cannot
keep a dialog open while it is still starting. Nothing is spent before that
prompt anyway.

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

Each line also records the bucket, the project (the origin remote as
`gitlab.com/you/repo`, so it matches on every machine) and the host.

## Where the ledger lives

All reads and writes go through `openStore()` in `kit/scripts/lib/ledger.mjs`.
A store has three methods: `append(line)`, `read(query)` and `describe()`.
`AGENT_LEDGER` chooses the store:

| `AGENT_LEDGER` | Store |
|---|---|
| unset | `.agent/costs.jsonl` in the project |
| `file:~/agent-ledger.jsonl` | one file for every project on this machine (or in a synced folder) |

To report to a central service, add a store to `openStore()`, for example one
for `https://` that POSTs lines and GETs them back with the query as
parameters, and set `AGENT_LEDGER` to its URL on each machine. The Pi
extension and `scripts/cost` don't change. Bucket reports already span
projects; branch reports filter to the current project.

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
  session logs (they would take the bucket from `AGENT_BUCKET`).
- A remote store.
- A CI template that runs `scripts/verify`.
