# Changelog

The npm package `ngcoach`, the Claude Code plugin `ngcoach` and the Docker images `ngcoach-server` and
`ngcoach-dashboard` share one version.

## 0.3.0 (unreleased)

ngcoach v2: capture in every repo, a dashboard, hints, and optional team mode. Spec:
`docs/superpowers/specs/2026-12-09-ngcoach-v2-design.md`.

**Breaking:** each repo now keeps its own database in `.ngcoach/data/` (git-ignored). v1 data is not imported.
Run `ngcoach init` in each repo.

### Added
- **Per-repo storage**:
  - Run `ngcoach init` in each repo you want to capture.
  - Secrets are replaced with `[REDACTED]` before anything is stored.
  - `ngcoach delete <id>` and `ngcoach delete --all`. Deleted prompts are never imported again.
- **Claude Code plugin** (`/plugin marketplace add santoshyadavdev/ng-center`, then install `ngcoach`):
  - Prompts are captured as you type them, and completed when Claude stops.
  - A one-time notice explains what is captured and how to opt out.
  - `ngcoach privacy`.
- **`ngcoach dashboard`**: a local Angular dashboard on 127.0.0.1. Views: overview, history with delete, score over
  time, recurring mistakes, repos, full-text search, digest, suggestions.
  - Open it with the link the command prints (`/#token=...`). The key in it changes on every run and is never served,
    so other users on the same computer can't open your dashboard.
- **`ngcoach digest`**: the last 24 hours (or `--since`) compared with the period before.
- **`/ngcoach:review`**: your own Claude session analyses your recent prompts and saves hints and `AGENTS.md`
  suggestions.
  - `ngcoach suggest` approves suggestions into `AGENTS.md`, never `CLAUDE.md`.
  - Angular rules that keep firing also become suggestions.
- **Team mode** (optional, self-hosted):
  - Commands: `ngcoach init --team <url>`, `ngcoach login` (GitHub), `ngcoach sync` (automatic after 15 minutes
    idle or 30 minutes), `ngcoach suggest --team`.
  - Only summaries are sent unless a developer opts in to sharing prompt text with names removed.
  - Local deletions are deleted on the server too.
  - Team server (Node and Postgres) and team dashboard, both as Docker images, with a `docker-compose.yml` and
    deployment guides, including the dashboard on Cloudflare.
- Works in any repo, not only Angular. The Angular rules only apply to Angular projects.
- Building from source needs Node.js 22.22.3+, 24.15+ or 26+ (the Angular CLI's range). Running ngcoach still
  needs Node.js 22.13+.
