# ngcoach v2: live capture, dashboard and team mode — Design

Date: 2026-12-09
Status: Ready for review. All questions answered (section 11).
Builds on: [2026-10-03-angular-prompt-coach-design.md](2026-10-03-angular-prompt-coach-design.md) (v1, implemented as `ngcoach scan` / `report` / `doctor`).

## 1. Goal

A developer adds ngcoach to a repo (any tech stack; Angular repos get the extra Angular rules). From then on, every prompt they type into Claude Code is captured automatically, with secrets removed, into a database that belongs to that repo. They open `ngcoach dashboard` to see their history and scores, run `/ngcoach:review` inside Claude Code to get hints on how to prompt better, and approve suggested lines for `CLAUDE.md` / `AGENTS.md`. Teams can also send summaries, and prompts with names removed, to a team server they host themselves.

## 2. Decisions (from the 2026-12-09 discussion)

| Topic | Decision |
|---|---|
| Users | Solo developers and teams |
| Tech stack | Any repo. The general prompt rules run everywhere; the Angular rules run only in Angular projects |
| Capture | Claude Code plugin with a prompt hook, plus the existing `ngcoach scan` for Copilot and Cursor |
| Storage | One SQLite database per repo, in the repo, ignored by git |
| Prompts outside a repo | Not captured |
| Secrets | Each secret is replaced with `[REDACTED]`; the rest of the prompt is kept. Nothing sensitive is ever written to disk |
| Deleting | Developers can delete their prompts. A deletion also removes the prompt from the team server |
| Dashboard | `ngcoach dashboard` starts a local server. The UI is an Angular app |
| Dashboard views | Prompt history, score over time, top recurring mistakes, per-repo breakdown, search |
| Analysis | `/ngcoach:review` plugin command. The developer's current Claude Code session does the analysis, so no extra API key is needed |
| Where hints appear | On the dashboard, and in a digest (`ngcoach digest` in the terminal, plus a dashboard page) |
| `CLAUDE.md` / `AGENTS.md` | ngcoach suggests lines and writes each one into the file only after the developer approves it |
| Team data | A small server the team hosts, backed by Postgres. Each developer's ngcoach sends data to it |
| Self-hosting | Teams host both the server and the team dashboard themselves. They ship as Docker images; there is no hosted ngcoach service |
| Team sign-in | GitHub sign-in, for the CLI and the team dashboard. Only members of the GitHub organization the server is set up for, and only for repos they can access on GitHub |
| Uploader identity | The server stores which GitHub account sent each upload but never shows it. Whoever runs the server can turn this off |
| Repos per server | One team server holds many repos |
| Names in shared prompts | Other people's names are removed too, not just the developer's own |
| When data is sent | After 15 minutes without a new prompt, or 30 minutes after the last send, whichever comes first |
| Who can turn team mode on | Anyone who can commit `team.json` (no admin list for now) |
| Team-wide `AGENTS.md` lines | Any developer on the team can approve one; approving opens a pull request under that developer's GitHub account |
| Suggestion target file | Always `AGENTS.md` (created if missing). `CLAUDE.md` is never edited |
| Digest window | Last 24 hours by default |
| Default sharing mode | Private (summaries only) until the developer chooses otherwise |
| v1 data in `~/.ngcoach` | Ignored. There are no v1 users to migrate |
| Team dashboard shows | Summaries (scores, recurring mistakes, counts) and prompt text with names removed |
| Team consent | Committing `team.json` turns team mode on. Each developer sees a notice the first time a prompt is captured. Developers start in private mode (only summaries leave their machine) and can switch to sharing prompt text with names removed |
| Distribution | npm package `ngcoach`, plus a Claude Code plugin marketplace listing, also named `ngcoach` |

### What changes from v1

- **Storage moves from `~/.ngcoach/ngcoach.db` to one database per repo.**
- **Team sharing moves from committing anonymized files to git to a team server.** The `share` / `suggest` git flow in v1 §3 is dropped.
- **LLM analysis moves from bring-your-own-key to `/ngcoach:review`.** v1's `@ngcoach/llm` provider layer is dropped.
- **Prompts are redacted before they are stored.** v1 stored raw text and only redacted shared summaries.

## 3. Packaging

The repo becomes a pnpm workspace (the split that v1 §2 planned for):

| Package | Published | Contents |
|---|---|---|
| `packages/ngcoach` | npm `ngcoach` | Today's `src/` (core, ingest, context, rules, store, report, cli) plus the new modules: redact, hook, dashboard server, digest, review, suggest, sync. The built dashboard is shipped inside it |
| `packages/dashboard` | no (private) | Angular app. The build copies its output into `ngcoach`'s `dist/dashboard` |
| `packages/server` | Docker image `ngcoach-server` | Team server: HTTP API over Postgres, GitHub sign-in |
| `packages/dashboard` (team build) | Docker image `ngcoach-dashboard` | The same Angular app built in team mode, served as static files. Can also be deployed to any static host |
| `plugin/` | marketplace | Claude Code plugin: hooks and the `/ngcoach:review` command |

The plugin holds no logic. Its hooks call the `ngcoach` binary, so the plugin and the CLI never disagree about the database or the redaction rules.

## 4. Repo layout created by ngcoach

```
<repo>/
  .ngcoach/
    team.json          # committed. Team mode config: server URL. Only exists in team mode
    data/              # git-ignored
      ngcoach.db       # this repo's SQLite database
      local.json       # this developer's choices: private mode, notice shown
  .claude/settings.json  # committed in team mode: enables the ngcoach plugin for everyone
```

`ngcoach init` creates `.ngcoach/data/`, adds `.ngcoach/data/` to `.gitignore`, and, when given `--team`, writes `team.json` and the Claude Code plugin settings for the developer to commit.

**Which repo a prompt belongs to:** ngcoach is not limited to JavaScript, so the v1 `projectRoot()` rule is extended:

1. Inside a git repo, the v1 rule still applies (an Angular project root wins, then the nearest `package.json`), but only below the git top-level folder.
2. If no `package.json` is found, the git top-level folder is the repo.
3. Outside any git repo, the prompt is not captured, even if a `package.json` exists (per the "prompts outside a repo" decision).

**SQLite settings:** WAL mode (`pragma journal_mode = wal`) plus the existing `busy_timeout`, so several Claude Code sessions and the dashboard can use the database at the same time.

## 5. Capture

### 5.1 Claude Code plugin

Two hooks, both calling `ngcoach hook <event>` with the hook's JSON on stdin:

| Hook | What ngcoach does |
|---|---|
| `UserPromptSubmit` | Resolve the repo from `cwd`; stop if there is none. Redact the prompt. Store it as a **pending** event with `source = transcript_path`. On the first capture in this repo, show the notice (§7.2) |
| `Stop` | Re-read `transcript_path` with the existing Claude Code adapter and call `replaceSource(transcript_path, …)`. This replaces pending events with complete ones that have follow-ups and an outcome, using the same code path as `scan` |

Because the hook and `scan` use the same `source` key and the same adapter, a prompt captured by the hook and later found again by `scan` is stored only once.

**Hook rules:** never block or change the prompt, always exit 0, finish within a short time limit, and log errors to `.ngcoach/data/hook.log` instead of the terminal.

### 5.2 `ngcoach scan`

It stays as it is today, with two changes:
- It writes each event into the database of the repo the event belongs to, instead of one global database. Events with no repo are dropped.
- It skips events that were deleted (§7.3).

### 5.3 Redaction (before anything is written)

One `redact(text, repo)` function, used by the hook, `scan`, and before data is sent to the team server. It replaces each match with `[REDACTED]`:

- Known token formats: cloud provider keys, GitHub / npm / Slack / Anthropic / OpenAI tokens, JWTs, private key blocks
- Credentials inside URLs and connection strings (`user:password@`)
- `KEY=value` / `"key": "value"` pairs whose key name looks secret (`password`, `secret`, `token`, `api_key`, …)
- Literal values from the repo's `.env*` files
- High-entropy strings above a set length

If redaction throws an error, the prompt is not stored (fail closed). Redaction applies to prompt text, follow-ups and evidence snippets.

## 6. Analysis

### 6.1 Rules (unchanged)

The deterministic rulebook from v1 runs on every event and gives findings and the weakness score.

### 6.2 `/ngcoach:review`

A plugin slash command. Its instructions tell Claude to:

1. Run `ngcoach review export [--since …]`, which prints the developer's recent redacted prompts, their findings, and the repo's `ProjectProfile` as JSON.
2. Analyze them and write back structured results: hints for each prompt, recurring patterns, and candidate `CLAUDE.md` / `AGENTS.md` lines.
3. Run `ngcoach review save` with that JSON on stdin. ngcoach validates it against a schema and stores it.

The dashboard and the digest show the saved results. Only redacted text is exported, and it goes only to the Claude session the developer is already using.

### 6.3 Suggestions for `CLAUDE.md` / `AGENTS.md`

There are two sources: the candidate lines from `/ngcoach:review`, and lines built from rule guidance for findings that keep coming back. Each suggestion is stored with its status (`pending`, `approved`, `rejected`). When the developer approves one, from `ngcoach suggest` (an interactive yes/no prompt for each line) or a dashboard button, ngcoach appends it to `AGENTS.md` in the working tree, creating the file if needed. The developer commits it. Lines already in the file are not suggested again. Team-wide suggestions go through a pull request instead (§8.5).

### 6.4 Digest

`ngcoach digest` (terminal) and the dashboard's Digest page show the same content for a time window, the last 24 hours by default (`--since` changes it):
- score trend compared with the previous window
- the top recurring mistakes
- the latest hints from `/ngcoach:review`
- suggestions waiting for approval

## 7. Privacy, consent and deleting

### 7.1 What leaves the machine

| Mode | Sent to the team server |
|---|---|
| Solo (no `team.json`) | Nothing |
| Team, private mode (the default) | Summaries only |
| Team, sharing mode (developer opted in) | Summaries, plus redacted prompt text with names removed (§8.3) |

### 7.2 Notice

The first time a prompt is captured in a repo, the developer sees a short message: what is captured, where it is stored, whether team mode is on, that they are in private mode, and the commands to share prompt text (`ngcoach privacy share`), go back to private (`ngcoach privacy private`) and delete (`ngcoach delete`). `local.json` records that the notice was shown.

### 7.3 Deleting

- `ngcoach delete <id>`, `ngcoach delete --all`, and delete buttons on the dashboard.
- A deleted event's id goes into a `deleted` table, so `scan` and the `Stop` hook never import it again, even with `scan --rebuild`.
- In team mode, the deletion is sent to the server, which removes the prompt and recalculates the summaries it was part of.

## 8. Team server

### 8.1 What it is

A Node HTTP service plus Postgres, run by the team on their own infrastructure. It receives data from developers' ngcoach and serves the JSON API for the team dashboard.

**Self-hosting.** Three containers: `ngcoach-server`, `ngcoach-dashboard` (static Angular build behind a small web server) and Postgres. The repo ships a `docker-compose.yml` that runs all three, and a deployment guide covering environment variables (database URL, GitHub OAuth app id and secret, public URLs, allowed origins), TLS, and backups. The dashboard image only needs the server's public URL, so the two can also be deployed on different hosts.

**Sign-in.** The team creates a GitHub OAuth app and gives its id and secret to the server. Developers sign in from the terminal with `ngcoach login` (GitHub device flow); the team dashboard uses the GitHub web sign-in. 

**Who may sign in.** Whoever runs the server sets the GitHub organization(s) it serves (`NGCOACH_GITHUB_ORGS`). Only members of those organizations can sign in. Each request is also limited by repo: a developer can upload data for a repo, and see its data on the team dashboard, only if they have access to that repo on GitHub. The server checks membership and repo access with the developer's GitHub token and caches the result for a short time.

### 8.2 Data sent to it

- Summaries for each developer and repo: counts, score per day, finding counts per rule, recurring patterns
- In default mode: redacted prompt text with names removed, together with its findings and score
- Deletions

Every upload carries the developer's random id from `local.json`. Deletions and private mode work through this id. The team view never shows who wrote a prompt. The server also stores which GitHub account sent each upload. This is never shown on the team dashboard or returned by the API. It exists so the person running the server can deal with misuse and so deletions can be checked against the account that sent the data. Whoever runs the server can turn it off with `NGCOACH_STORE_UPLOADER=false` (on by default); with it off, only the random id is stored.

**Several repos.** One server holds data for many repos. Each upload is tagged with the repo's GitHub `owner/name`, read from the git remote. `team.json` only needs the server URL.

### 8.2a When data is sent

Data is sent after 15 minutes without a new prompt, or 30 minutes after the last send, whichever comes first. The `Stop` hook starts a short-lived background `ngcoach sync --when-due` process if one is not already running. It sends once the condition is met, then exits. `ngcoach sync` sends immediately. If the server is unreachable, data waits locally and is sent next time.

### 8.3 Removing names

Before sending, ngcoach replaces names in the prompt text with `[NAME]` (in addition to §5.3):

- the developer's own git name, email and GitHub username
- names and usernames of the GitHub organization's members, which the server provides to signed-in clients
- other likely personal names, found with a name-detection pass. This is approximate: it will miss some names and remove some words that aren't names

Removing names only applies to prompt text sent to the team server. The developer's own local database keeps names, so their dashboard stays readable.

### 8.4 Who controls team mode

For now, anyone who can commit `team.json` can turn team mode on or change the server URL. An admin list may be added later.

### 8.5 Team-wide `AGENTS.md` suggestions

The team dashboard shows `AGENTS.md` lines suggested from patterns across the team. Any signed-in developer can approve one. Approving does not write to the branch. A pull request that adds the line is opened under the approving developer's own GitHub account: from the CLI with `ngcoach suggest --team`, or from the team dashboard, where the server uses that developer's GitHub sign-in for this one request. The team reviews it as usual. This needs the GitHub sign-in to have permission to open pull requests on the repo.

## 9. Dashboard (Angular)

`ngcoach dashboard` starts a local HTTP server on `127.0.0.1` that serves the built Angular app and a JSON API over the repo's database, then opens the browser.

| View | Shows |
|---|---|
| History | All prompts, newest first, with findings, outcome and delete |
| Score over time | Average weakness score per day / week |
| Recurring mistakes | Rules and `/ngcoach:review` patterns ranked by how often they occur |
| Repos | Breakdown by repo (in team mode, across the team's repos) |
| Search | Full-text search over prompts (SQLite FTS5) |
| Digest | §6.4 |
| Suggestions | Pending `CLAUDE.md` / `AGENTS.md` lines with approve / reject |

In team mode, the team server serves the same app, reading from Postgres. Views that show prompt text only show text that developers in default mode sent.

## 10. Milestones

1. **Per-repo storage:** per-repo database, WAL, redaction, the `deleted` table, `ngcoach delete`, `ngcoach init`
2. **Plugin:** hooks, notice, marketplace manifest
3. **Dashboard and digest**
4. **Analysis:** `/ngcoach:review`, `review export` / `review save`, suggestions with approval
5. **Team:** server, Postgres schema, GitHub sign-in, sync on idle / 30 minutes, private mode, remote deletion, team dashboard, team `AGENTS.md` pull requests
6. **Self-hosting:** Docker images, `docker-compose.yml`, deployment guide, Cloudflare guide for the team dashboard (§12)
7. **Publish:** npm, plugin marketplace, Docker images

Each milestone ships with tests, following v1 §7. Redaction gets its own test suite of known secrets, which must all be removed.

**To check against the Claude Code docs during milestone 2:** the exact hook input fields (`prompt`, `cwd`, `transcript_path`, `session_id`), how a hook shows a message to the user, the plugin and marketplace manifest formats, and how a committed `.claude/settings.json` enables a plugin for the whole team.

## 12. Deployment

What runs where. Nothing here is a hosted ngcoach service: developers install the CLI and plugin themselves, and teams host the server and team dashboard themselves.

| Part | Runs on | Shipped as | Notes |
|---|---|---|---|
| CLI (`ngcoach`) | Each developer's machine | npm package `ngcoach` | Includes the built local dashboard |
| Claude Code plugin | Each developer's Claude Code | Plugin marketplace entry `ngcoach` | Calls the installed CLI |
| Local dashboard | Each developer's machine (`ngcoach dashboard`, `127.0.0.1` only) | Inside the npm package | Reads the repo's own database. Never deployed anywhere |
| Team server | The team's infrastructure | Docker image `ngcoach-server` | Needs Postgres. Can't run on a static host |
| Team dashboard | The team's infrastructure, or any static host | Docker image `ngcoach-dashboard`, or the static build files | Talks to the team server over HTTPS |
| Postgres | The team's infrastructure or a managed provider | — | Any Postgres the server can reach |

### 12.1 Team server and Postgres

- `docker-compose.yml` runs the server, the dashboard and Postgres together. This is the simplest setup.
- The server reads its settings from environment variables:
  - `DATABASE_URL`
  - GitHub OAuth app id and secret
  - `NGCOACH_GITHUB_ORGS`
  - `NGCOACH_STORE_UPLOADER`
  - the public URL of the server
  - `NGCOACH_ALLOWED_ORIGINS`: the dashboard origins the server accepts requests from
- The server runs database migrations on start.
- The deployment guide covers TLS (put the server behind a reverse proxy that handles HTTPS), backups of Postgres, and upgrading.

### 12.2 Team dashboard on a static host (including Cloudflare)

The team dashboard is a static Angular build, so it can be deployed to any static host. Cloudflare is the documented example. Three things make this work:

1. **The server address is set at deploy time, not at build time.** The app loads a `config.json` next to `index.html` at startup, containing the team server's URL. One build then works for every team, and the Docker image writes the same file from an environment variable.
2. **The server accepts the dashboard's origin.** The team adds the dashboard's address (for example its Cloudflare URL or custom domain) to `NGCOACH_ALLOWED_ORIGINS`. The server answers browser requests only from listed origins.
3. **GitHub sign-in returns to the dashboard.** The team adds the dashboard's address to its GitHub OAuth app's allowed callback URLs.

The dashboard holds no data and no secrets. Everything it shows comes from the team server after sign-in, so a public static host is fine.

The Cloudflare guide (milestone 6) covers building the dashboard, adding `config.json`, deploying the files, setting a custom domain, and the two server/GitHub settings above. Cloudflare's current product names and steps are checked when the guide is written.

### 12.3 Releases

npm package, plugin marketplace entry and both Docker images share one version number and are released together. The server rejects uploads from a CLI version it does not support, with a message saying which version to install.

## 11. Open questions

None. All questions were answered on 2026-12-09 and 2026-12-10 and are folded into the sections above.

**To check during implementation** (facts about outside tools, not product decisions):
- Claude Code: hook input fields, how a hook shows a message to the user, plugin and marketplace manifest formats, enabling a plugin through a committed `.claude/settings.json`
- GitHub: the smallest OAuth scopes that allow checking organization membership, checking repo access, and opening pull requests, for both the device flow and the web flow
- Name detection: pick a library or approach that runs locally with no network calls
