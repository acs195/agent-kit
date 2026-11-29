# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-11-29

### Added

- Initial release of agent-kit.
- `AGENTS.md` and `CLAUDE.md` templates for agent process and conventions.
- `scripts/verify` plus `scripts/lib/verify-runner.sh` as the single definition of done.
- `.githooks/pre-push` to run verify before every push.
- Cost ledger with per-project, per-branch, and per-bucket tracking.
- Pi extension (`user/pi/ledger.ts`) that records spend in every directory.
- Claude Code hooks (`user/claude/ledger.mjs`, `user/claude/settings.mjs`) that record Claude Code sessions in the same ledger.
- `agent-cost` report for spend and verify results.
- TypeScript preset and example project.
- GitLab and GitHub CI templates.
- Installer (`install.sh`) for both user-level and project-level setup.

[0.1.0]: https://github.com/acs195/agent-kit/releases/tag/v0.1.0
