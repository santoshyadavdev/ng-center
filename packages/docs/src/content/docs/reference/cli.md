---
title: CLI
description: askright commands, report options, repo resolution and exit codes.
sidebar:
  order: 1
---

## Commands

This is the same list `askright help` prints.

| Command | What it does |
|---|---|
| `init` | Set up askright in this repo. `--repo <path>` sets up another repo, `--no-history` skips prompts from before setup, `--team <url>` uses a team server (writes `.askright/team.json` and `.claude/settings.json` for you to commit) |
| `scan [--rebuild]` | Import prompts from Claude Code, Copilot CLI, Grok Build desktop and Codex into the repos where askright is set up |
| `report` | Show this repo's prompts most worth improving (options below) |
| `delete <id>...` | Permanently delete prompts (ids from `report`; 6+ characters). `--all [--yes]` deletes every prompt in the repo, `--repo <path>` another repo |
| `dashboard` | Open this repo's dashboard in your browser (127.0.0.1 only). `--port <n>` (default 4517, or the next free port if 4517 is taken), `--no-open` |
| `digest` | Summary of the last 24 hours. `--since <when>` (`24h`, `7d` or an ISO date), `--json` |
| `review export\|save` | Used by `/askright:review` in Claude Code |
| `skills` | Find long prompts you keep writing; point to an installed skill that covers them or draft a `SKILL.md`. `--all`, `--write <name\|n>[:id]`, `--personal`, `--json`, `--online` (also look for a public skill on anthropics/skills and skills.sh; sends only each group's top 4 words). See [Turn repeated prompts into skills](/guides/skills/) |
| `suggest` | Approve or reject `AGENTS.md` suggestions one by one; also `suggest list`, `suggest approve <n>`, `suggest reject <n>` |
| `suggest --team` | Team `AGENTS.md` suggestions; approving opens a pull request |
| `login [--server <url>]` | Sign in to this repo's team server with GitHub |
| `logout` | Sign out of the team server |
| `sync` | Send this repo's data to the team server now |
| `privacy [private\|share]` | Show or set what you send to a team server (default private) |
| `hints [on\|off]` | Show or set a short hint in Claude Code when a prompt breaks a `warn` rule (default off) |
| `hook <user-prompt\|stop>` | Used by the Claude Code plugin; reads the hook JSON on stdin |
| `doctor` | Check adapters and this repo's setup |
| `help` | Show the help |

## `report` options

| Option | Meaning |
|---|---|
| `--repo <path>` | Report on another repo instead of the current one. Accepts relative paths and subfolders (see below) |
| `--agent <id>` | Only prompts from `claude-code`, `copilot`, `cursor` (Grok Build) or `codex` |
| `--since <when>` | Only prompts on or after an ISO date (`2026-10-01`) or within the last N days (`7d`) |
| `--limit <n>` | How many prompts to show (default 10) |
| `--json` | Print machine-readable JSON instead of text |
| `--html <file>` | Write a self-contained HTML report to `<file>` |

`--json` and `--html` cannot be combined. If your filters match nothing, `report` says "No prompts matched the filters." Each prompt shows a short id for `askright delete`.

## How repos are resolved

A prompt belongs to the git repo of the folder the agent ran in. askright walks up from that folder to the first one containing `.git` (a folder, or a file for worktrees and submodules). The home folder is never a repo, so a dotfiles repo there doesn't count. No `.git` found means the prompt is not captured.

Inside the repo, sessions started in a subfolder such as `src/app` or a monorepo's `apps/web` still count for the workspace:

1. The first folder between the session's folder and the git root that is already set up with `askright init` wins, so upgrading askright never moves a repo's prompts.
2. Otherwise the first folder in that range that has a `package.json` and is a workspace root wins. A workspace root has a workspace config (`pnpm-workspace.yaml`, `nx.json`, `turbo.json`, `lerna.json`, `rush.json`), a lockfile (`pnpm-lock.yaml`, `package-lock.json`, `yarn.lock`, `bun.lock`, `bun.lockb`) or a `workspaces` field in its `package.json`.
3. Otherwise the nearest folder with a `package.json` wins.
4. Otherwise the git root.

`--repo` resolves its argument the same way, so `askright report --repo .` works from any subfolder. `askright init` skips rule 1, so running it in a new package creates that package's own database. If the package belongs to a workspace that is already set up, `init` stops without changing anything and prints the command to set the workspace up again.

## Exit codes

| Code | Meaning |
|---|---|
| `0` | Success |
| `1` | `scan`: at least one adapter reported an error (the summary is still printed). `doctor`: a problem was found. `init`, `report`, `delete`: not inside a git repo, or askright is not set up there. Any command: an I/O error such as an unwritable `--html` path, shown as `askright: <message>` |
| `2` | Invalid usage, such as an unknown command or bad option, or `delete` ids that match no prompt or several |
