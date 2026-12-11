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

## Milestone 5: team mode (CLI side)

- **One wire contract**, `packages/ngcoach/src/team/protocol.ts` (exported as `ngcoach/team`), shared by the CLI, the
  server and the team dashboard. The server resolves it through a `source` export condition in development and
  `dist` at runtime.
- **GitHub scopes `read:org repo`**:
  - `read:org` is the documented scope for org membership.
  - `repo` is needed to read private repo permissions and to commit and open the AGENTS.md pull request (the
    contents API names `repo` for OAuth tokens).
  
  `repo` is broad. The server uses it only for access checks and for pull requests the developer approves, and
  the login message says so. A GitHub App would allow narrower permissions; that would be a later change.
- **The CLI signs in with GitHub's device flow directly, with no client secret.** The token is stored in
  `~/.ngcoach/credentials.json` (mode 0600), keyed by server URL. New OAuth apps get 8-hour expiring tokens from
  2027-01-05, and refreshing needs the client secret, so the CLI refreshes through the server
  (`POST /api/v1/auth/refresh`).
- **The CLI sends the GitHub token itself as the bearer token**, and the server checks it against GitHub (cached).
  This avoids a second credential type for the CLI.
- **The repo is identified by its GitHub `owner/name`, read from the `origin` remote** (or the first GitHub
  remote). A repo with no GitHub remote can't sync, and `init --team` warns about this.
- **Sync model**:
  - Daily summaries are a full snapshot each time, so deletions and rescoring are always reflected exactly.
  - Prompt text (share mode only) is incremental: the CLI remembers a hash of what it sent for each prompt, and
    sends new or changed prompts plus deletions.
  - Switching to private removes all of that developer's prompt text from the server.
  - At most 2000 prompts per request; larger histories take several requests within one sync.
- **Pending prompts are not sent** until they are final, so half-captured prompts never reach the team.
- **Name removal happens only on the copy that is sent.** The local database keeps names, as the spec says.
  Known names (git identity, GitHub login, org members from the server) are matched as whole words: logins and
  full names ignore case, single parts of a name only match when capitalized. Emails are always removed. A rough
  pass also catches "ask Priya", "thanks Jan de Vries" and "Dr. Alice Moore", with tool names such as Claude and
  Angular excluded. Angular syntax (`@if`, `@Component`, `@angular/core`) is deliberately left alone.
- **Background sync**: the Stop hook starts a detached `ngcoach sync --when-due`, unless one is already running
  (a lock file holding the pid, and stale locks are taken over).
  - The process waits until 15 minutes pass without a prompt or 30 minutes since the last send, sends once and
    exits.
  - It gives up after 35 minutes, and the next Stop hook starts a new one.
  - Deleting or changing privacy mode marks the repo as having changes, so they are sent too.
- **`init --team` also enables the plugin for everyone** through `.claude/settings.json`
  (`extraKnownMarketplaces.ngcoach` pointing at the GitHub repo `santoshyadavdev/ng-center`,
  `enabledPlugins["ngcoach@ngcoach"]`), keeping existing settings. The developer commits both files.
- **The server URL must be https**, except for localhost and 127.0.0.1, which are for trying the server locally.

## Milestone 5: team server

- **`packages/server` (`@ngcoach/server`, private)**: plain `node:http`, `pg`, no framework or ORM. Tests use
  PGlite (Postgres in WebAssembly), because this machine has no Docker or Postgres. Tests also include an
  end-to-end run of the real CLI sync code against the real server app.
- **Migrations run on start**, each in its own transaction holding `pg_advisory_xact_lock`, so several replicas
  can start at once.
- **Auth**: a bearer token is either a GitHub token (CLI) or an `ngs_` dashboard session.
  - Sessions are random tokens stored as SHA-256 hashes.
  - The GitHub token behind a session is encrypted with AES-256-GCM, using a key derived (HKDF) from
    `NGCOACH_SECRET`. Changing the secret signs everyone out of the dashboard.
  - User, membership and repo-access checks are cached for 5 minutes, keyed by token hash. Org member names are
    cached for 1 hour.
  - A repo's owner must be one of `NGCOACH_GITHUB_ORGS`, and the caller needs pull access to it.
- **CORS**: a request whose Origin isn't in `NGCOACH_ALLOWED_ORIGINS` gets 403. Requests with no Origin (the CLI)
  pass.
- **Version check** applies to `/api/v1/sync` only; a missing or older `X-Ngcoach-Version` gets 426 with the
  minimum version. The default minimum is the server's own major.minor.0.
- **Never returned**: the uploader's GitHub login (stored only when `NGCOACH_STORE_UPLOADER` is not false) and
  developer ids. Prompt items carry `sessionId: ''`. Tests check every response for leaks.
- **Ownership**: a prompt id belonging to another developer, or to another uploader when uploaders are stored, is
  never overwritten or deleted by a sync.
- **Team suggestions**: an AGENTS.md line that two or more developers of a repo have locally (pending or approved)
  becomes a team suggestion. The first developer's wording wins.
  - Approving marks the suggestion first, so two approvals can't open two PRs, then opens a PR as the approver:
    branch `ngcoach/agents-md-<id>`, AGENTS.md updated with the same append logic as the CLI.
  - If GitHub fails, the suggestion goes back to pending and the caller gets 502.
  - `already-in-file` marks it approved without a PR.
- **Data that only has days**: team scores and mistakes count whole UTC days; `since` includes the day it falls in.
  The digest counts a day when its 00:00 UTC falls in the window.
- **Rule severity and guidance** reach the server through `RULE_INFO`, exported from `ngcoach/team`, so the team
  dashboard explains findings like the local one.
- **Search** uses a generated `tsvector` column (`simple` configuration) with a GIN index, and the last word as a
  prefix.
- **Team dashboard**: GitHub web sign-in returns to the dashboard's own `/auth/callback`, which posts the code to
  `/api/v1/auth/exchange`, as in spec §12.2.
  - The session lives in sessionStorage, cleared on 401 or expiry.
  - Team mode has no delete controls: developers delete locally and the deletion syncs.
- **Private mode and team suggestions** (from the #6 review): private mode sends summaries only, as §7 promises, so
  AGENTS.md suggestion lines are synced in sharing mode only, with names removed and without their reasons. Team
  suggestions therefore come from developers in sharing mode. Revisit if teams want lines without sharing prompts.
- **Sync ordering** (from the #6 review): each sync request carries `snapshotAt`, and the server refuses a share
  request older than a private one it already applied for that developer (409). Same-developer syncs are serialized
  by locking a `developers` row, which also records the account that owns the developer id.
- **OAuth client id**: every team server has its own GitHub OAuth app, so the CLI can't pin one. It refuses scopes
  beyond `read:org repo`, and `NGCOACH_GITHUB_CLIENT_ID` lets a team pin its app's id.

## Milestone 6: self-hosting

- **Server image**: two stages on `node:24-slim`.
  - `pnpm deploy --prod` gives a standalone folder with only runtime dependencies (`pg`, `semver` and the built
    `ngcoach` workspace package).
  - Runs as the `node` user, with a `HEALTHCHECK` on `/healthz`.
- **Dashboard image**: the Angular build behind `nginxinc/nginx-unprivileged` (non-root, port 8080).
  - An entrypoint script writes `config.json` from `NGCOACH_API_BASE` at start, so one image fits every team, as
    in spec §12.2.
  - It refuses non-https URLs (localhost excepted) and characters that would break the JSON.
  - `config.json` is served `no-store`, `index.html` `no-cache`, hashed bundles immutable.
  - The app also revalidates `config.json` on every load, so static hosts whose cache headers we can't set
    (Cloudflare) pick up changes without a rebuild.
- **docker-compose.yml**: Postgres 17, server and dashboard, bound to 127.0.0.1 and meant to sit behind a TLS
  proxy. The deployment guide shows Caddy as the example. Required settings fail fast with `${VAR:?}`.
- **Cloudflare guide**: uses Workers static assets with `not_found_handling: "single-page-application"` and no
  Worker script, because Cloudflare's Pages overview now says new static sites should start on Workers. The
  team server is not on Cloudflare: it needs Node and Postgres.
- **CI**:
  - The test job now runs a real Postgres 17 service. `packages/server/tests/postgres.test.ts` runs migrations,
    including two at once, plus sync, search and a rollback against it; it is skipped locally without
    `TEST_DATABASE_URL`.
  - A docker job builds both images (no push) and smoke-tests them: the server refuses to start without config,
    the dashboard serves config.json and the SPA fallback, and refuses an http API base.
  - No image is pushed anywhere, because publishing is milestone 7 and needs your go-ahead.
- **Not verified on this machine**: there is no Docker or nginx here. I checked the image build steps by
  running them in clean folders with only the files each Dockerfile copies, and both produced a working build.
  The real image builds run in CI.

## Milestone 7: release prep (nothing published)

- **Nothing was published**: no npm publish, no image push, no marketplace change, no tag. Publishing needs your
  go-ahead and your npm account.
- **Version stays 0.2.0.** `scripts/set-version.mjs <version>` sets it in every shipped file (root, ngcoach,
  server, dashboard, plugin.json). A test fails if they differ or if CHANGELOG.md has no section for it. Choosing
  the first public version number is yours.
- **Added a LICENSE file (MIT, "Copyright (c) 2026 Santosh Yadav")**. Every package.json and plugin.json already
  said MIT, but the repo had no license text. Change the holder if it should be someone else.
- **The npm package** now includes README.md and LICENSE, copied in `prepack`, plus keywords, homepage, bugs,
  `publishConfig.access: public` and provenance.
  - The `ngcoach/team` export no longer points types at `src/`, which isn't published. The server still gets the
    types through the `source` condition.
  - Checked by packing the tarball, installing it in a fresh project, and running `init` and `dashboard` from
    it. The dashboard UI was served from the package.
- **Release workflow** (`.github/workflows/release.yml`) runs only on a `v*.*.*` tag.
  - It checks the tag against every version and the changelog, then tests and builds.
  - It then publishes to npm (needs an `NPM_TOKEN` secret) and pushes both images to GHCR.
  - The publishing jobs use a `release` environment. `docs/releasing.md` says to add yourself as a required
    reviewer, so even a pushed tag publishes nothing without your approval.
- **The plugin marketplace is this repo**, so the plugin "release" is the plugin.json version on master.

## Review fixes (CodeRabbit on PR #3)

CodeRabbit found six real problems in milestone 2. I fixed them on `feat/v2-m2-plugin-capture` and merged up through
every stacked branch (merge commits, no force pushes):
- **Windows `.cmd` shim paths are quoted** for the shell, so installs under paths with spaces still capture.
- **A prompt deleted while pending no longer comes back.** When the Stop hook gives it its final id, the store
  remembers the deleted pending prompt by source and text, and drops the complete version once. That id is then
  deleted for good, including for `scan --rebuild`.
- **`local.json` is written atomically** (temp file and rename). Every change re-reads the file first
  (`updateLocalSettings`), so the hook, `ngcoach privacy` and sync don't overwrite each other's fields.
- **The first-capture notice now reflects both the privacy mode and whether team mode is on.**
- **Stop now logs unreadable transcripts** to `hook.log`.
- **The README explains how to install the CLI before it is on npm.**

The fix commit on M2 also picked up the Angular build cache by mistake, because that older branch didn't ignore
`.angular`. The next commit removes it and ignores `.angular`. It is still in that branch's history; squash-merging
PR #3 keeps it out of master.

## Confirmed by you (2026-12-10)

- **Version 0.3.0** for the first public release (set everywhere with `scripts/set-version.mjs`).
- **Keep team AGENTS.md pull requests, and the `read:org repo` OAuth scopes they need.** `repo` is also what lets
  the server check access to private repos.
- **npm package name `ngcoach`, license MIT** (LICENSE: "Copyright (c) 2026 Santosh Yadav"). `npm view ngcoach`
  returned 404 on 2026-12-10, so the name was free then. Nothing has been published.

## Review fixes (CodeRabbit on PR #4, 2026-12-11)

Fixed on `feat/v2-m3-dashboard` and merged up through M4 to M7. The choices behind them:
- **The local dashboard token is in the link only.** `/config.json` no longer returns it. `ngcoach dashboard`
  prints and opens `http://127.0.0.1:<port>/#token=...`. The app keeps the token in `localStorage` and removes it
  from the address bar. Before, any process on the computer, including other OS users, could fetch the token from
  127.0.0.1. The token only works while that run of `ngcoach dashboard` is alive. (Team sessions still use
  `sessionStorage`.)
- **Dev setup:** `ng serve` proxies `/config.json` to the running `ngcoach dashboard`, and `dev/config.json` with
  its fixed `dev` token is gone. That token never matched the random one, so the old dev setup could not work.
- **Search index:** the schema is created in one transaction. A database without the index (from before search)
  is rebuilt. FTS5 `secure-delete` is on, so deleted prompts don't linger in index segments.
- **Stale deletes:** if the Stop hook replaces a pending prompt between lookup and delete, the API returns 409, and
  the dashboard never says "Prompt deleted" for 0 deletions.
- **Node:** the workspace `engines` field is now the Angular CLI's build range (`^22.22.3 || ^24.15.0 || >=26.0.0`).
  The `ngcoach` package keeps `>=22.13` for running.
- **Not changed:** the digest still points to `/ngcoach:review` when there are no hints. That command is added in
  PR #5 (M4), stacked right on top, and nothing is released before the stack is merged.
