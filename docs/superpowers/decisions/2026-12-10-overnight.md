# Decisions made while the user was away (2026-12-10 → 2026-12-11)

The user asked Claude to keep going through all milestones without waiting. Every decision that the spec
(`docs/superpowers/specs/2026-12-09-ngcoach-v2-design.md`) did not already settle is listed here, so it can be
reviewed and reversed. Newest at the bottom of each milestone.

## Process

- One branch and one pull request per milestone. Each branch starts from the previous one, so the PRs are
  stacked: review and merge them in order. Nothing is merged by Claude.
- Nothing is published (npm, plugin marketplace, Docker registry). Publishing is permanent and public, so it is
  left ready for the user to run.
- No Docker, Postgres or `claude` CLI is installed on this machine. The server is tested against PGlite
  (Postgres compiled to WebAssembly), and the Docker images are built in CI only.

## Milestone 2: CI and Claude Code plugin

- Added GitHub Actions CI (typecheck, test, build on Node 22 and 24) and pinned `packageManager` to the pnpm
  version used locally, so CI installs the same pnpm.
