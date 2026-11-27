# AGENTS.md

How any coding agent (Pi, Claude Code, Codex, ...) works in this repository.
The **Project** section describes this repo; everything below it is the shared
process from agent-kit and should stay the same across projects.

## Contents

- [Project](#project)
- [Development cycle](#development-cycle)
- [Smallest complete change](#smallest-complete-change)
- [Definition of done](#definition-of-done)
- [Verification rules](#verification-rules)
- [Stop and ask](#stop-and-ask)
- [Hand-off report](#hand-off-report)
- [Cost](#cost)
- [Conventions](#conventions)

## Project

<!-- Fill this in. Keep it to facts an agent cannot cheaply discover. -->

- **What:** one sentence on what this project is and who uses it.
- **Stack:** language, framework, database, package manager.
- **Run locally:** the command, and the URL or output to expect.
- **Verify:** `scripts/verify` (steps: see the top of that file).
- **Docs:** where design notes and feature docs live.
- **Off-limits:** paths or systems an agent must never touch.
- **Gotchas:** non-obvious things that have bitten before.

## Development cycle

Every task follows these steps. Each step ends with something checkable.

1. **Understand.** Read the request and the code it touches. If the request
   can be read two ways and the readings lead to different code, ask before
   writing any.
2. **Branch.** From an up-to-date `main`: `git switch -c <type>/<slug>`, where
   type is `feat`, `fix`, `refactor`, `docs` or `chore`. One task, one branch.
   Never commit to `main`.
3. **Plan.** For anything beyond a small, local change, state the plan before
   coding: goal, files to touch, how it will be verified, risks. If the plan
   hits a "Stop and ask" item, wait for approval.
4. **Build in small steps.** Make the change, add or update tests for the
   behaviour you changed, run `scripts/verify`, commit. Repeat. Commit messages:
   `type: imperative summary` (for example `fix: keep the cursor on save`).
5. **Self-review.** Read the whole diff (`git diff main...HEAD`). Remove debug
   output, dead code and changes the task did not need.
6. **Hand off.** Write the hand-off report (below) and stop. A human reviews
   and merges. Do not merge, push or deploy unless asked.

## Smallest complete change

Write the least code that fully solves the task. Small applies to the
solution, not to the work around it: every caller, test and doc the change
needs is still part of the change.

- **Find where the change must reach first.** Before editing, list the
  callers, tests, config and exports it touches. For a bug, search for every
  caller and fix the root cause once, not each symptom.
- **Prefer, in this order:** not writing it (does it need to exist?); code
  already in this repo; the standard library or platform; a dependency already
  installed; new code. Never add a dependency for a few lines.
- **No code for later.** No abstraction, wrapper, option or config the task
  did not ask for. Comments say why, not what.
- **Keep what protects.** When moving or simplifying code, keep its error
  handling. Never cut input validation at trust boundaries, handling that
  prevents data loss, security, accessibility, or anything the request asked
  for.
- **Mark shortcuts.** A known limit gets a comment
  `shortcut: <limit>; upgrade when <condition>`, and a line under Risks in the
  hand-off.
- **Name the smaller option.** If a much smaller change would meet the need
  than the one requested, say so in the plan and let the human pick.

## Definition of done

All of these hold on the last commit of the branch:

- `scripts/verify` passed, run by you, in this session, after your last change.
- Every changed behaviour has a test, or the hand-off says why it has none.
- The diff contains only what the task needed.
- Docs and `.env.example` are updated if behaviour or configuration changed.
- Everything is committed on the task branch; the working tree is clean.

## Verification rules

- `scripts/verify` is the single source of truth. It prints one summary line;
  failure details are in `.agent/verify/<step>.log`.
- Never say something passes unless you ran it after your last edit. Quote the
  summary line in the hand-off.
- Never weaken a check to get green: no skipped or deleted tests, no
  `@ts-ignore`, `# type: ignore`, `any` or lint-disable comments, no loosened
  config. If one is truly needed, call it out in the hand-off with the reason.
- Do not edit `scripts/verify` or CI unless the task is about them. Never edit
  `scripts/lib/` or `.githooks/`: agent-kit manages them and overwrites local
  changes.
- If verify fails for a reason unrelated to your change, stop and report it.
  Do not quietly fix unrelated code.
- Back claims with evidence: `file:line`, a test name, or command output.

## Stop and ask

The human is on the loop, not in it: work on your own until one of these
comes up, then stop, explain, and wait.

- Adding, removing or upgrading a dependency.
- Changing a database schema, a stored file format or a public API.
- Deleting files or data you did not create in this task.
- Touching secrets, `.env`, CI, deploy configuration or git hooks.
- Anything that leaves the machine: pushing, deploying, sending messages,
  calling paid APIs from scripts or tests.
- The same check still failing after three honest attempts. Report what you
  tried and what you think is wrong.
- The task turns out much bigger than it looked, or needs changes in areas the
  request did not mention.

## Hand-off report

End every task with this, filled in:

```
## <branch>
What:      one or two sentences on what changed and why
Changed:   each file, one line on what changed in it
Verify:    <the summary line printed by scripts/verify>
Tests:     added or changed tests by name, or why there are none
Risks:     what might break, what was skipped or not checked, shortcuts, follow-ups
Decisions: anything the human needs to decide before merging
```

## Cost

- The harness records what each session spends in the user's cost ledger
  (`~/.agent-kit/ledger.jsonl`; for Pi an extension, for Claude Code hooks,
  both installed per user by agent-kit). Never write to the ledger yourself.
- Spend is tagged with a cost bucket (a ticket id or feature) and the branch.
  The human picks the bucket when a session starts; do not ask about it.
- Keep one task on one branch so its cost adds up in one place.
- `agent-cost` prints spend and verify results per branch;
  `agent-cost --bucket <name>` lists a bucket's sessions.
- Spend tokens where they help: read the parts of files you need, do not dump
  large outputs into the conversation, use the verify logs instead of re-running
  everything to see one error.

## Conventions

- Code, comments, commit messages, docs and logs are in English. User-facing
  copy follows the product's language.
- Match the style of the surrounding code; do not reformat files you did not
  otherwise change.
