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
  bucket** (a ticket id, a feature), the project and the branch, so cost adds
  up per feature across sessions. It is one file per user,
  `~/.agent-kit/ledger.jsonl`, written by a Pi extension and by Claude Code
  hooks that run in every directory: in a project, in a plain git repo, or in a
  folder with no git at all.
- **`agent-cost`** reports spend per project, bucket or branch, with verify
  results, from any directory.
- **A CI config** (GitLab or GitHub) runs the same `scripts/verify`, so a push
  made with `--no-verify` is still checked.

AGENTS.md is guidance; the scripts and hooks are what enforce it. An agent can
ignore a paragraph, but it can't push past a failing hook without `--no-verify`.

<p align="center">
  <img src="assets/screenshots/hero.png" alt="agent-kit overview" width="850">
</p>

## Contents

- [Set up once per machine](#set-up-once-per-machine)
- [Use it outside a project](#use-it-outside-a-project)
- [Start a new project](#start-a-new-project)
- [Add to an existing project](#add-to-an-existing-project)
- [Update the kit in a project](#update-the-kit-in-a-project)
- [CI](#ci)
- [Day to day](#day-to-day)
- [Cost buckets](#cost-buckets)
- [Support](#support)
- [Contributing](#contributing)
- [License](#license)
- [Claude Code](#claude-code)
- [How the ledger counts](#how-the-ledger-counts)
- [Where the ledger lives](#where-the-ledger-lives)
- [Layout](#layout)
- [Not yet](#not-yet)

## Set up once per machine

```bash
git clone <agent-kit remote> <agent-kit>
<agent-kit>/install.sh --user
```

This sets up three things, all running the code in the checkout, so `git pull`
in `<agent-kit>` updates them:

- `~/.pi/agent/extensions/agent-kit-ledger.ts`, which loads the Pi ledger
  extension. Pi loads it in every directory, without project trust.
- Ledger hooks in `~/.claude/settings.json` for Claude Code (if `~/.claude`
  exists). The first change keeps the original as
  `settings.json.agent-kit.bak`. See [Claude Code](#claude-code).
- `agent-cost` in `~/.local/bin`.

Rerun `install.sh --user` if you move the checkout.

## Use it outside a project

Nothing to install per directory: start Pi or Claude Code anywhere. Spend is
recorded against the nearest directory holding an `AGENTS.md`, else the git
repo's top level, else the directory the session runs in. The bucket picker
works as usual in Pi.

| Where Pi runs | Project name in the ledger | Branch |
|---|---|---|
| a git repo with an `origin` | `gitlab.com/you/repo` | the checked-out branch |
| a git repo without a remote | its path, `~/dev/thing` | the checked-out branch |
| a directory without git | its path, `~/scratch/idea` | `-` |

`agent-cost --projects` lists them all. What you don't get outside a project
is the process: no `AGENTS.md`, no `scripts/verify`, no hook. For that,
install the kit into a git repo (below).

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
3. **Install the kit:** `<agent-kit>/install.sh .`
4. **Fill in the Project section of `AGENTS.md`**: what it is, stack, how to run
   it, what is off-limits, known gotchas. Leave the rest as it is.
5. **Set the `STEPS` in `scripts/verify`** (for example `pnpm check`,
   `pnpm test`, `pnpm build`) and run `scripts/verify` until it passes.
6. **Check the CI config** the installer created (see [CI](#ci)). Its job
   installs dependencies, then runs `scripts/verify`; adjust the image or the
   install command if your project differs.
7. **Commit the setup to `main`.** This is the one commit that goes straight
   there; from now on, work happens on branches.
8. **Start Pi in the project.** Your first prompt opens the
   [cost bucket](#cost-buckets) picker. (If it doesn't, run
   `install.sh --user` once; see [Set up once per machine](#set-up-once-per-machine).)

## Add to an existing project

1. **Start from a clean `main`**, then branch: `git switch -c chore/agent-kit`.
2. **Install the kit:** `<agent-kit>/install.sh .`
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

Installing with `--no-hooks` leaves `core.hooksPath` alone, for projects that
already manage their own git hooks.

## Update the kit in a project

```bash
<agent-kit>/install.sh .     # from the project root, on a branch
scripts/verify
```

The installer always overwrites the kit-managed files and never touches the
files the project owns:

| Kit-managed (overwritten) | Project-owned (created once) |
|---|---|
| `scripts/lib/verify-runner.sh` | `AGENTS.md` |
| `.githooks/pre-push` | `CLAUDE.md` |
| | `scripts/verify` (its `STEPS`) |
| | the CI config (`.gitlab-ci.yml` or `.github/workflows/verify.yml`) |

The ledger extension and `agent-cost` are not in the project: they run from
the kit checkout (see [Set up once per machine](#set-up-once-per-machine)), so
`git pull` in the checkout updates them for every project.

Changes to `kit/AGENTS.md` therefore don't reach existing projects on their
own. Copy over the sections that changed, leaving the Project section alone.

The installer also adds `.agent/` to `.gitignore`: verify logs and results
stay local to the machine.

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
5. Check what it cost with `agent-cost --bucket <id>`.

Commands:

```bash
scripts/verify                 # verify: PASS (types ok 2s, test ok 1s) on feat/x@a1b2c3d
agent-cost                     # this project: spend, sessions and verify pass/runs per branch
agent-cost --branch feat/x     # one branch, split by model and by session
agent-cost --projects          # every project: total, sessions, first and last use
agent-cost --buckets           # every bucket: total, sessions, first and last use
agent-cost --bucket PROJ-123   # its sessions: start date, cost, project, branch
```

`agent-cost` works out the project from the directory it runs in, the same way
the extension does; `--dir <path>` picks another. Add `--json` to any command
for machine-readable output.

<p align="center">
  <img src="assets/screenshots/verify.png" alt="scripts/verify passing" width="700">
</p>

<p align="center">
  <img src="assets/screenshots/cost-projects.png" alt="agent-cost --projects" width="700">
</p>

## Cost buckets

A bucket is what a session's spend is for, usually a ticket id. A feature that
takes five sessions over three days is one bucket, and `--bucket` totals it.

<p align="center">
  <img src="assets/screenshots/cost-bucket.png" alt="agent-cost --bucket" width="750">
</p>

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

## Claude Code

Claude Code sessions go into the same ledger, with `tool: "claude-code"`.
`install.sh --user` registers `user/claude/ledger.mjs` as a `Stop`,
`SubagentStop` and `SessionEnd` hook. Each run reads the session's transcript
(`~/.claude/projects/…/<session>.jsonl`) and its subagents' transcripts, and
appends one line per project and branch for the API responses it has not
counted yet.

- **Cost** is computed from the token counts, since transcripts carry no
  dollars: Anthropic API list prices from `user/lib/prices.mjs` (dated; update
  it when prices change), including both cache-write durations, fast mode,
  US-only inference and web searches. On a Claude subscription this is what the
  same usage would cost on the API. Bedrock and Vertex prices are not modelled.
  A model missing from the table is recorded at $0, with `unpriced: true`.
- **Counting starts fresh** at the hook's first run: earlier responses, also
  those in a session you resume, are never counted. State is in
  `~/.agent-kit/claude-code/` (`since`, and `seen`, the message ids counted).
- **Each response counts once**, by message id, across all sessions: resuming
  or forking copies earlier responses into a new transcript, and they are
  skipped there.
- **Branch and project** come from each response (Claude Code records the cwd
  and git branch with it), so a session that switches branches splits its cost.
- **Bucket:** there is no picker. Start Claude Code with `AGENT_BUCKET=PROJ-1`
  (or `none`). Otherwise a session keeps the bucket it started with: the
  branch's last bucket in that project, or a ticket id in the branch name.
- **The hook never blocks Claude Code:** errors go to stderr and it exits 0.
  Spend it could not record is picked up by its next run.

## How the ledger counts

Each line in the ledger is a delta: the usage since that session's
previous line, tagged with the branch checked out at the time. Pi writes lines
whenever it settles after a prompt and when the session ends; Claude Code's
hooks at the end of each turn and session (see [Claude Code](#claude-code)).
As a result:

- summing lines never double counts;
- a session that switches branches splits its cost between them;
- resuming or forking a session counts only the new turns, not the copied history;
- a crash loses at most the turn in progress.

Usage outside assistant messages counts too: tools that call models,
compaction summaries and cache warming.

Each line also records the bucket, the project (the origin remote as
`gitlab.com/you/repo`, so it matches on every machine, or else the path) and
the host.

## Where the ledger lives

All reads and writes go through `openStore()` in `user/lib/ledger.mjs`.
A store has three methods: `append(line)`, `read(query)` and `describe()`.
`AGENT_LEDGER` chooses the store:

| `AGENT_LEDGER` | Store |
|---|---|
| unset | `~/.agent-kit/ledger.jsonl`, every project on this machine |
| `file:~/Sync/agent-ledger.jsonl` | another file, for example in a folder synced between machines |

To report to a central service, add a store to `openStore()`, for example one
for `https://` that POSTs lines and GETs them back with the query as
parameters, and set `AGENT_LEDGER` to its URL on each machine. The Pi
extension, the Claude Code hook and `agent-cost` don't change. Project and bucket reports
span projects; branch reports filter to the current project.

## Layout

```
kit/              files install.sh copies into a project
user/             installed once per user, run from here: Pi extension, Claude Code hook, prices, agent-cost
presets/          scripts/verify and CI templates, one set per stack (typescript for now)
examples/         a project with the kit installed
tests/            tests for the kit, including Pi end to end with a fake provider
scripts/verify    the kit's own verify
.gitlab-ci.yml    runs it in CI
```

## Not yet

- A Python preset and example.
- A Codex adapter that writes the same ledger from its session logs.
- Switching a Claude Code session's bucket mid-session (Pi has `/bucket`).
- A remote store.

## Support

- **Node:** 22 or newer (the Pi extension and tests rely on Node's built-in TypeScript support).
- **Pi:** the extension is tested against the version of Pi that provides the `ExtensionAPI` used in `user/pi/ledger.ts`.
- **Claude Code:** the hooks read transcripts written by Claude Code to `~/.claude/projects/`.

If something does not match your setup, open an issue with the output of `scripts/verify` and the versions you are running.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for how to run tests, add presets, and submit changes.

## License

agent-kit is released under the [MIT License](LICENSE).
