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

## Milestone 3: workspace, dashboard and digest

- **pnpm workspace**: the CLI moved to `packages/ngcoach` (published as `ngcoach`), and the Angular app lives in
  `packages/dashboard` (private). The root `package.json` is a private workspace root. `plugin/` and
  `.claude-plugin/` stay at the root, because the marketplace must be at the repo root.
- **Angular 22.3** (latest), generated with the Angular CLI. `@angular/cli` and `@angular/build` are pinned to
  **22.3.0**, not 22.3.1: this machine's pnpm refuses packages published less than a day ago, and 22.3.1 came
  out today. Unpin after a day if you like. I did not loosen the release-age policy. The lockfile was
  re-resolved from scratch under that policy.
- **No chart library**: charts are hand-written SVG, to keep the bundle small and avoid a dependency.
- **The built dashboard ships inside the npm package** (`dist/ui`), copied by
  `packages/ngcoach/scripts/copy-dashboard.mjs`. A root `pnpm build` builds the dashboard first, then the CLI.
- **`ngcoach dashboard` security**: it binds to 127.0.0.1 only, on default port **4517**.
  - Requests whose Host header isn't `127.0.0.1:<port>` or `localhost:<port>` are refused, which blocks DNS
    rebinding.
  - Every `/api` call needs a random per-run token, served from `/config.json` and sent as
    `X-Ngcoach-Token`. Other websites can't read that file cross-origin, so they can't call the API.
- **`/config.json` doubles as the team-mode config** from spec §12.2 (`mode`, `apiBase`, `token`), so local
  and team dashboards load configuration the same way.
- **Search** uses SQLite FTS5 over prompt and follow-up text, kept in sync by triggers. User input is turned
  into quoted words with a prefix match on the last one, so FTS syntax can't break the query.
- **Score over time** uses UTC days, and weeks starting on Monday (UTC). Empty buckets are returned as zero.
- **Digest** compares the window with the previous window of the same length. "Better" means a lower average
  weakness score. When either window has no prompts the trend is "no-data", not a guess. The default window is
  24h, as decided.
- **Repos view (local)** lists every repo this machine has seen prompts for (from `~/.ngcoach/state.db`),
  marking which are set up. Prompt counts are shown only for repos that are set up.

## Milestone 4: /ngcoach:review, hints and AGENTS.md suggestions

- **No model or API key in ngcoach.** `/ngcoach:review` is a plugin slash command, and the developer's own Claude
  session does the analysis, as decided. ngcoach only provides two plain commands:
  - `ngcoach review export`: redacted prompts, weakest first, plus profile and current AGENTS.md, as JSON
  - `ngcoach review save`: validates Claude's JSON with zod and stores it
- **The command's `allowed-tools` only permits `ngcoach review export/save`** (plus the `npx` forms), so the
  review can't run anything else without asking. It is told never to edit AGENTS.md itself.
- **Save input travels by stdin through a quoted heredoc**, so nothing in the JSON is expanded by the shell.
- **Limits on what Claude can store**: a summary of up to 2000 characters, 1 to 10 hints, and up to 10
  suggestions. Prompt ids in hints that don't exist in the database are dropped, not trusted.
- **Two sources of suggestions**:
  - review: lines Claude proposes
  - rule: a hard-coded line for each Angular rule, suggested once that rule fires in 3 or more prompts within
    30 days
  
  Generic prompt-quality rules (vague, no target, no acceptance) have no AGENTS.md line, because they are
  about how the developer writes prompts, not about how the agent behaves.
- **No duplicates**: a suggestion is skipped if AGENTS.md already contains the line, or if the same line was ever
  suggested before, even if it was rejected. Comparison ignores case, list markers and extra spaces. A
  rejection is therefore permanent for that wording.
- **Approved lines are appended under `## Learned from ngcoach`** in AGENTS.md. The file or the section is
  created if missing, and other content is never rewritten. AGENTS.md only, never CLAUDE.md, as decided.
  Nothing is committed: the developer reviews and commits it.
- **`ngcoach suggest` asks y/n/skip/quit for each suggestion in a terminal**. When stdin isn't a terminal it
  lists instead of waiting, so scripts and CI never hang. `suggest approve|reject <n>` exists for scripts.
- **The digest shows the latest review's hints** (up to 5) and the number of pending suggestions. The dashboard
  gets a Suggestions page and a "Latest review" card.
