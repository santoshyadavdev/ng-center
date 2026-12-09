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

- Added GitHub Actions CI (typecheck, test, build on Node 22 and 24) using pnpm 12, the version used locally.
  `pnpm-workspace.yaml` allows esbuild's install script (pnpm 12 refuses to install otherwise).
- **How the plugin finds the CLI** (the open question from the end of M1): the hook script looks for
  `node_modules/ngcoach` in the session's folder or above it first (a devDependency of the repo), then for an
  `ngcoach` on PATH (a global install). If neither exists it does nothing. No `npx`, so no download or delay
  on every prompt.
- Plugin layout follows the Claude Code docs: `plugin/.claude-plugin/plugin.json`, `plugin/hooks/hooks.json`,
  `plugin/scripts/run.mjs`, and `.claude-plugin/marketplace.json` at the repo root pointing at `./plugin`.
- Hook time limits: 10 s for the prompt hook, 30 s for the Stop hook. The script itself gives up after 8 s and
  25 s, so Claude Code never has to kill it.
- **First-capture notice** uses `systemMessage` in the hook's JSON output. The docs describe `systemMessage` as
  shown to the user but give no `UserPromptSubmit` example, so this **needs a manual check in Claude Code**.
  If it doesn't show, the fallback is a `SessionStart` hook.
- New outcome `pending` for prompts captured by the hook before the session log is read. Pending prompts
  don't get the +2 "retried/abandoned" score.
- The Stop hook reuses `scan` for just that session's log, without overwriting the adapter stats of the last
  full `ngcoach scan`.
- `ngcoach privacy [private|share]` stores the choice in `.ngcoach/data/local.json` (git-ignored). Private is
  the default, as decided. It has no effect until the team server exists (M5).
- Plugin and package versions are both 0.2.0, kept equal by a test (the shared version rule from spec §12.3).
