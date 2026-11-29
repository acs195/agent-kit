# Contributing to agent-kit

Thanks for taking the time to contribute. This is a small project, so a little
care goes a long way.

## What belongs here

- **Bug fixes** for `scripts/verify`, the ledger, `agent-cost`, or the installer.
- **New presets** for stacks other than TypeScript (Python is the obvious next one).
- **Adapters** for other agent harnesses that write the same ledger format.
- **Documentation** improvements and clarifications.

## What to avoid

- Big refactors that change the shape of `AGENTS.md` or the ledger format
  without discussion first.
- Adding dependencies for a few lines of code.
- Project-specific logic that belongs in a project's own `scripts/verify`.

## Project layout

| Directory | Purpose |
|---|---|
| `kit/` | Files copied into a project by `install.sh`. These are **kit-managed**: the installer overwrites them on update. |
| `presets/` | Per-stack `scripts/verify` and CI templates. A project owns the copied file, but the preset is the starting point. |
| `user/` | Installed once per machine by `install.sh --user`: the Pi extension, Claude Code hooks, `agent-cost`, prices, and ledger store. |
| `examples/` | A project with the kit installed, used by the kit's own verify step. |
| `tests/` | Tests for the kit. `tests/pi.test.ts` needs `pi` installed or it skips itself. |

## Running the tests

You need Node 22 or newer, `git`, and optionally `pi` for the end-to-end Pi test.

```bash
# Run the kit's own verify gate (tests + example install + example verify)
scripts/verify

# Run only the Node test suite
npm test
```

The Pi end-to-end test uses a fake provider so it makes no network calls and
spends no money. It skips itself if `pi` is not on `PATH`.

## Adding a preset

1. Create `presets/<name>/`.
2. Add a `verify` script that sets `STEPS` and sources `kit/scripts/lib/verify-runner.sh`.
3. Add `gitlab-ci.yml` and `github-ci.yml` templates that install dependencies
   and run `scripts/verify`.
4. Add an example project in `examples/<name>/` and make the root `scripts/verify`
   exercise it.
5. Update the README and this file.

## Commit style

Follow the convention in `kit/AGENTS.md`:

```
type: imperative summary
```

Examples: `fix: keep verify logs out of artifacts`, `feat: add python preset`.

## Branch and merge process

1. Branch from an up-to-date `main`: `feat/short-name` or `fix/short-name`.
2. Make the change, run `scripts/verify`, commit.
3. Open a pull request with a short description and the verify summary line.
4. Wait for a maintainer to merge.

## Code of conduct

Be respectful, assume good intent, and keep feedback concrete and actionable.
