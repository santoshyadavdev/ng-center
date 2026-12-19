# Changelog

The npm package `askright`, the Claude Code plugin `askright` and the Docker images `askright-server` and
`askright-dashboard` share one version. Each pull request adds its user-facing changes under `## Unreleased`;
the Release workflow turns that heading into the version and date.

## Unreleased

### Changed
- **askright is no longer Angular-specific.** The eight `ng/*` rules are gone. Every rule now runs in every repo,
  whatever the language or framework. Opening an older repo database drops `ng/*` findings and the AGENTS.md
  suggestions they made that you hadn't decided yet; approved and rejected lines stay.
- **New `gen/test-runner` rule** replaces `ng/test-runner`. It flags a prompt that names a different test runner
  than the project uses: Vitest, Jest, Mocha or Jasmine/Karma from `package.json`, RSpec or Minitest from the
  `Gemfile`.
- **Repo folders are found the same way for every stack.** A session started in a subfolder belongs to the nearest
  folder already set up with `askright init`, so existing repos keep their prompts. In a repo not set up yet, it
  belongs to the nearest workspace root (a workspace config such as `pnpm-workspace.yaml` or `nx.json`, a lockfile,
  or a `workspaces` field), not the nearest Angular project. A workspace that is already set up now also captures
  prompts started inside its packages that aren't set up, as Angular workspaces did before. Those prompts are stored
  locally and follow the workspace's privacy mode.
- **`askright init` no longer resets a workspace from inside one of its packages.** It stops, changes nothing and
  prints the command to set the workspace up again.
- **`gen/test-runner` only stays quiet for prompts that move away from the other runner toward the project's own**
  ("switch from `jest` to `vitest`", "remove karma"). It no longer stays quiet for any prompt that says "refactor"
  or "migrate", or for moves toward the other runner.
- **`askright scan` no longer drops prompts when the repo they belong to changes.** If a log's prompts now belong
  to another repo that doesn't take them (not set up yet, or older than its `init --no-history` start), they stay in
  the repo that stored them until the new one does.
- **Team sync only counts a prompt as sent when the server stored it.** A prompt whose id another developer already
  owns on the server is sent again on a later sync, so it shows up once the other copy is gone. Needs a 0.4 server;
  older servers keep the previous behaviour.
- `gen/no-target` counts more file types as a target (`.py`, `.go`, `.rs`, `.rb`, `.java`, `.vue`, `.yml` and others).

## 0.3.1 (2026-12-17)

### Added
- **`askright skills`** finds the long prompts you keep writing (in 3 or more sessions) and, for each one, points
  you to a skill you already have, or drafts a new `SKILL.md` with `--write <group>`. Use `--all` to look across
  every repo where askright is set up.
- **`askright skills --online`** also looks for a public skill for each group. It sends a few keywords, never your
  prompts. Off by default.

### Changed
- Validation now uses valibot instead of zod. This covers agent transcripts, team-sync requests and review
  output. Nothing changes for users: the same input is accepted and rejected as before.

## 0.3.0 (2026-12-14)

Renamed from ngcoach to askright. askright v2: capture in every repo, a dashboard, hints, and optional team mode. Spec:
`docs/superpowers/specs/2026-12-09-ngcoach-v2-design.md`.

**Breaking:** each repo now keeps its own database in `.askright/data/` (git-ignored). v1 data is not imported.
Run `askright init` in each repo.

### Added
- **Rewrites in `/askright:review`**: the review also rewrites a few of your weakest prompts the way they should
  have been asked. They show as "Try instead" on the History page and in `askright report`, are redacted before
  they are stored, and are never sent to a team server.
- **Live hints** (`askright hints on`): the Claude Code plugin shows a short hint when a prompt you send breaks a
  `warn` rule. Off by default; the prompt is never blocked or changed.
- **Two new rules**: `gen/fix-without-error` (says something fails but includes no error or output) and
  `gen/multiple-tasks` (3 or more separate changes in one prompt). `gen/no-target` and `gen/no-acceptance` now also
  check requests that start with remove, delete, rename, write, move or replace.
- **Fewer false corrections**: replies such as "no worries" or "actually, also add …" no longer count as
  corrections.
- **Stops count against a prompt.** Pressing Esc or rejecting one of the agent's actions adds 2 to the prompt's
  score, like a correction, and shows as "stopped N times" in reports and the dashboard. Read from Claude Code,
  Codex and Copilot CLI logs. Run `askright scan --rebuild` to count them in prompts already imported.
- **Cursor is shown as Grok Build**, its new name since 2026-11-30, in the CLI help, the dashboard and the
  docs. The agent id stays `cursor`, so `--agent cursor` and stored prompts keep working. askright reads the
  desktop app only; sessions from the Grok Build terminal tool are not imported yet.
- **Codex support**: `askright scan` imports prompts from the Codex CLI and the Codex desktop app
  (`~/.codex/sessions/` and `~/.codex/archived_sessions/`). Use `--agent codex` to filter by it.
- **New look** for the dashboard and the docs site: dark and light themes, the Geist typeface, nav icons and
  colour-coded scores. The docs site has a dashboard demo with sample data at `/demo/`.
- **New logo**, a terminal caret followed by a tick, in the dashboard, the docs site and the README. The docs
  site has a share image (`og:image`) for links posted on social sites and chat apps.
- **Per-repo storage**:
  - Run `askright init` in each repo you want to capture.
  - Secrets are replaced with `[REDACTED]` before anything is stored.
  - `askright delete <id>` and `askright delete --all`. Deleted prompts are never imported again.
- **Claude Code plugin** (`/plugin marketplace add santoshyadavdev/askright`, then install `askright`):
  - Prompts are captured as you type them, and completed when Claude stops.
  - A one-time notice explains what is captured and how to opt out.
  - `askright privacy`.
- **`askright dashboard`**: a local Angular dashboard on 127.0.0.1. Views: overview, history with delete, score over
  time, recurring mistakes, repos, full-text search, digest, suggestions.
  - Open it with the link the command prints (`/#token=...`). The key in it changes on every run and is never served,
    so other users on the same computer can't open your dashboard.
- **`askright digest`**: the last 24 hours (or `--since`) compared with the period before.
- **`/askright:review`**: your own Claude session analyses your recent prompts and saves hints and `AGENTS.md`
  suggestions.
  - `askright suggest` approves suggestions into `AGENTS.md`, never `CLAUDE.md`.
  - Angular rules that keep firing also become suggestions.
- **Team mode** (optional, self-hosted):
  - Commands: `askright init --team <url>`, `askright login` (GitHub), `askright sync` (automatic after 15 minutes
    idle or 30 minutes), `askright suggest --team`.
  - Only summaries are sent unless a developer opts in to sharing prompt text with names removed.
  - Local deletions are deleted on the server too.
  - Team server (Node and Postgres) and team dashboard, both as Docker images, with a `docker-compose.yml` and
    deployment guides, including the dashboard on Cloudflare.
- Works in any repo, not only Angular. The Angular rules only apply to Angular projects.
- Building from source needs Node.js 22.22.3+, 24.15+ or 26+ (the Angular CLI's range). Running askright still
  needs Node.js 22.13+.
