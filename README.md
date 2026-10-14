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
- **A CI config** (GitLab or GitHub) runs the same `scripts/verify`, so a push
  made with `--no-verify` is still checked.

AGENTS.md is guidance; the scripts and hooks are what enforce it. An agent can
ignore a paragraph, but it can't push past a failing hook without `--no-verify`.

## Contents

- [Start a new project](#start-a-new-project)
- [Add to an existing project](#add-to-an-existing-project)
- [Update the kit in a project](#update-the-kit-in-a-project)
- [CI](#ci)
- [Day to day](#day-to-day)
- [Cost buckets](#cost-buckets)
- [How the ledger counts](#how-the-ledger-counts)
- [Where the ledger lives](#where-the-ledger-lives)
- [Layout](#layout)
- [Not yet](#not-yet)

## Start a new project

1. **Create the repo** and give it a remote before installing. The ledger names
   the project after its `origin` (`gitlab.com/you/repo`), which keeps the name
   the same on every machine.
   ```bash
   git init -b main my-app && cd my-app
   git remote add origin git@gitlab.com:you/my-app.git
   ```
2. **Scaffold the app** however you normally do: copy a skeleton, or run your
   framework's generator.
3. **Install the kit:** `~/dev/agent-kit/install.sh .`
4. **Fill in the Project section of `AGENTS.md`**: what it is, stack, how to run
   it, what is off-limits, known gotchas. Leave the rest as it is.
5. **Set the `STEPS` in `scripts/verify`** (for example `pnpm check`,
   `pnpm test`, `pnpm build`) and run `scripts/verify` until it passes.
6. **Check the CI config** the installer created (see [CI](#ci)). Its job
   installs dependencies, then runs `scripts/verify`; adjust the image or the
   install command if your project differs.
7. **Commit the setup to `main`.** This is the one commit that goes straight
   there; from now on, work happens on branches.
8. **Start Pi in the project** and accept project trust once, so
   `.pi/extensions/ledger.ts` loads. Your first prompt opens the
   [cost bucket](#cost-buckets) picker.

## Add to an existing project

1. **Start from a clean `main`**, then branch: `git switch -c chore/agent-kit`.
2. **Install the kit:** `~/dev/agent-kit/install.sh .`
   If the project already has an `AGENTS.md` or `CLAUDE.md`, the installer keeps
   it. Merge the kit's sections in by hand from `kit/AGENTS.md`, and make
   `CLAUDE.md` contain `@AGENTS.md`.
3. **Fill in the Project section of `AGENTS.md`.** The README and docs are the
   best source. Gotchas are worth the most: the rules a newcomer would break.
4. **Set the `STEPS` in `scripts/verify`** to the checks the project already
   has: type check, lint, tests, build. If it has no tests, say so in the
   Project section, so agents explain in the hand-off how they checked their
   change by hand.
5. **Run `scripts/verify` until it passes.** If an existing check fails, fix it
   or drop that step for now and note it; a gate that is always red gets
   ignored.
6. **Wire up CI.** If the project had no CI config, the installer created one.
   If it had one without `scripts/verify`, the installer kept it and printed
   the template to copy the job from (see [CI](#ci)).
7. **Commit, merge into `main` and push.** The pre-push hook now runs verify
   before every push, yours included. Skip it once with `git push --no-verify`,
   or turn it off with `git config --unset core.hooksPath`.
8. **Start Pi in the project** and accept project trust once.

Installing with `--no-hooks` leaves `core.hooksPath` alone, for projects that
already manage their own git hooks.

## Update the kit in a project

```bash
~/dev/agent-kit/install.sh .     # from the project root, on a branch
scripts/verify
```

The installer always overwrites the kit-managed files and never touches the
files the project owns:

| Kit-managed (overwritten) | Project-owned (created once) |
|---|---|
| `scripts/lib/` (verify runner, cost report, ledger store), `scripts/cost` | `AGENTS.md` |
| `.githooks/pre-push` | `CLAUDE.md` |
| `.pi/extensions/ledger.ts` | `scripts/verify` (its `STEPS`) |
| | the CI config (`.gitlab-ci.yml` or `.github/workflows/verify.yml`) |

Changes to `kit/AGENTS.md` therefore don't reach existing projects on their
own. Copy over the sections that changed, leaving the Project section alone.

The installer also adds `.agent/` to `.gitignore`: by default the ledger and
verify logs stay local to the machine (see
[Where the ledger lives](#where-the-ledger-lives)).

## CI

The installer adds a CI config that installs dependencies and runs
`scripts/verify`, the same gate as the pre-push hook. The hook can be skipped
(`--no-verify`, or no `core.hooksPath` on a fresh clone); CI can't. On failure
the job keeps `.agent/verify/` as an artifact, so the step logs are there to read.

| `origin` | File created |
|---|---|
| on `github.com` | `.github/workflows/verify.yml` (on pushes to `main` and on pull requests) |
| on a host with `gitlab` in its name | `.gitlab-ci.yml` (on every push) |
| anything else, or no remote | nothing |

`--ci gitlab|github|none` overrides the guess. The CI config is the project's:
it is created once and never overwritten, so add jobs to it freely. If the
file already exists and doesn't mention `scripts/verify`, the installer leaves
it alone and prints which template to copy the job from. Templates live next
to the verify preset, in `presets/<stack>/gitlab-ci.yml` and `github-ci.yml`.

## Day to day

The loop for each task:

1. Start Pi in the project and pick the cost bucket on the first prompt
   (usually the ticket id).
2. Describe the task. The agent follows `AGENTS.md`: it creates a branch,
   plans, builds in small commits that each pass `scripts/verify`, and stops at
   anything on the stop-and-ask list.
3. It ends with a hand-off report: what changed, the verify line, tests, risks
   and decisions for you.
4. You review the diff and merge. Pushing runs verify once more.
5. Check what it cost with `scripts/cost --bucket <id>`.

Commands:

```bash
scripts/verify                 # verify: PASS (types ok 2s, test ok 1s) on feat/x@a1b2c3d
scripts/cost                   # spend, sessions and verify pass/runs per branch
scripts/cost --branch feat/x   # one branch, split by model and by session
scripts/cost --buckets         # every bucket: total, sessions, first and last use
scripts/cost --bucket PROJ-123 # its sessions: start date, cost, project, branch
```

Add `--json` to any `scripts/cost` command for machine-readable output.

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
presets/          scripts/verify and CI templates, one set per stack (typescript for now)
examples/         a project with the kit installed
tests/            tests for the kit, including Pi end to end with a fake provider
scripts/verify    the kit's own verify
.gitlab-ci.yml    runs it in CI
```

## Not yet

- A Python preset and example.
- A Claude Code and Codex adapter that writes the same ledger from their
  session logs (they would take the bucket from `AGENT_BUCKET`).
- A remote store.
