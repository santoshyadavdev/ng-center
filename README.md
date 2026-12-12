# askwell

A coach for the prompts you give AI coding agents, with extra checks for Angular projects.

askwell reads your local history from **Claude Code**, **GitHub Copilot CLI** and **Cursor**. It finds prompts that led to corrections, retries or vague results, and tells you how to ask better. It works in any git repo. In Angular projects it also checks each prompt against your project (Angular version, standalone, signals, zoneless, test runner).

Everything stays on your machine. askwell never sends prompts anywhere. Prompts are stored inside the repo they belong to, with secrets replaced by `[REDACTED]`.

The full documentation is an Astro site in [`packages/docs`](packages/docs/src/content/docs/). Run `pnpm docs:dev` to read it locally.

## Requirements

Running askwell needs Node.js 22.13 or newer (it uses the built-in `node:sqlite`).

Building it from source needs more, because the Angular CLI that builds the dashboard supports only Node.js 22.22.3+, 24.15+ or 26+. The workspace's `engines` field says the same.

## Install

From the first release (0.3.0) on:

```bash
npm install -g askwell
```

Before that, or to try unreleased changes, build it from a clone:

```bash
pnpm install && pnpm build                 # builds the dashboard, then the CLI
cd packages/askwell && pnpm link --global   # puts `askwell` on your PATH
```

Or skip the link and run `node packages/askwell/dist/bin.js <command>` from the clone.

The repo is a pnpm workspace: `packages/askwell` is the CLI, `packages/dashboard` is the Angular dashboard, `packages/server` is the team server, `packages/docs` is the documentation site, and `plugin/` is the Claude Code plugin.

## Usage

```bash
cd my-app
askwell init              # set up this repo (once)
askwell scan              # import new prompts (incremental)
askwell report            # this repo's top 10 prompts worth improving
askwell report --since 7d
askwell report --html report.html
askwell delete 3fa9c2e1   # permanently delete a prompt (id from report)
askwell doctor            # check this repo's setup and which agents were found
```

`askwell scan --rebuild` re-imports everything, for example after upgrading askwell. Deleted prompts stay deleted.

### Capture prompts automatically in Claude Code

The `askwell` Claude Code plugin saves each prompt the moment you send it, instead of waiting for `askwell scan`. After Claude replies, it reads the session log to add your follow-up corrections. It only acts in repos where you ran `askwell init`, and it never blocks or changes a prompt.

```bash
# in Claude Code
/plugin marketplace add santoshyadavdev/ng-center
/plugin install askwell@askwell
```

The plugin calls the `askwell` CLI, so install that too (see Install above), or add it as a devDependency of the repo (`pnpm add -D askwell`). The plugin looks in the repo's `node_modules` first, then on your PATH. If it can't find askwell, it does nothing.

The first time a prompt is captured in a repo, you see a short notice saying what is stored and how to delete it. Problems are written to `.askwell/data/hook.log` instead of your terminal.

To turn the plugin on for everyone who opens a repo, commit this to `.claude/settings.json`:

```json
{
  "extraKnownMarketplaces": {
    "askwell": { "source": { "source": "github", "repo": "santoshyadavdev/ng-center" } }
  },
  "enabledPlugins": { "askwell@askwell": true }
}
```

Each teammate still runs `askwell init` and installs the CLI; nothing is captured for them until they do.

### Dashboard and digest

```bash
askwell dashboard          # opens http://127.0.0.1:4517/#token=... for this repo (the link holds a per-run key)
askwell dashboard --port 5000 --no-open
askwell digest             # last 24 hours: trend, most frequent issues, hints
askwell digest --since 7d --json
```

The dashboard has these views:
- **Overview**: totals, recent trend and top issues
- **History**: every prompt with its findings, and delete buttons
- **Score over time**: lower is better
- **Recurring mistakes**
- **Repos**
- **Search**: full text
- **Digest**

It listens on 127.0.0.1 only, and each run uses a new access token, so other websites and other computers can't read your prompts. Stop it with Ctrl+C.

### Hints and AGENTS.md suggestions

In Claude Code, run **`/askwell:review`**. Your current Claude session reads your recent redacted prompts with `askwell review export` and looks for patterns, then stores:
- a short summary
- hints for you
- lines for `AGENTS.md` that would stop the agent needing the same corrections again

These go through `askwell review save`. Nothing is sent anywhere else.

```bash
askwell digest            # shows the latest hints and how many suggestions are waiting
askwell suggest           # go through suggestions: y adds the line to AGENTS.md, n rejects it
askwell suggest list      # or approve/reject by number: askwell suggest approve 3
```

askwell also suggests a line itself when an Angular rule fires in 3 or more prompts within 30 days, for example "use `@if`/`@for`".
- Approved lines go under a `## Learned from askwell` heading in `AGENTS.md`. askwell never edits `CLAUDE.md`.
- A line that is already in the file is never added twice.
- You can also approve and reject suggestions on the dashboard's **Suggestions** page.
- Review and commit `AGENTS.md` yourself.

### Team mode

A team can run its own askwell server (Node and Postgres; see `packages/server/README.md`) to see trends across developers and repos.

```bash
askwell init --team https://askwell.example.com   # once per repo; commit .askwell/team.json and .claude/settings.json
askwell login                                     # once per developer: GitHub sign-in in the browser
askwell privacy share                             # optional: also send redacted prompt text, names removed
askwell sync                                      # send now (otherwise automatic)
askwell suggest --team                            # team AGENTS.md suggestions; y opens a pull request as you
```

- **What is sent.** In private mode, the default, only daily summaries are sent: counts, scores, and findings per rule. In sharing mode, prompts are also sent, with secrets already redacted and names replaced by `[NAME]`, along with your pending and approved `AGENTS.md` suggestion lines (without their reasons). Name removal is approximate: names are replaced only where they are found, which can miss some. It looks for:
  - your git name and email
  - your GitHub login, also as an `@` mention
  - the names of your organization's members
  - names found by a rough pass that looks for patterns such as "ask Priya" or "Dr. …"
- **When.** The Claude Code plugin sends data after 15 minutes without a new prompt, or 30 minutes after the last send, whichever comes first. If the server can't be reached, data waits and is sent next time.
- **Team suggestions.** A line becomes a team suggestion when two or more developers in sharing mode have it. Developers in private mode don't contribute lines.
- **Deleting.** Prompts you delete locally are deleted on the server at the next successful sync (run `askwell sync` to do it now). Switching to private removes all your prompt text and suggestion lines from the server at the next successful sync. A line that already became a team suggestion stays on the team dashboard, without saying who suggested it, until someone approves or rejects it.
- **Who can see it.** Only members of the server's GitHub organizations can sign in, and they only see repos they can access on GitHub. The team dashboard never shows who wrote a prompt.

### Set up a repo

`askwell init` creates `.askwell/data/` in the repo, holding its database, and adds `.askwell/data/` to `.gitignore`. Only repos where you ran `init` get prompts; `scan` drops prompts from other repos and from folders outside any git repo, and shows how many it dropped.

By default the next `scan` also imports prompts you wrote in that repo before running `init`. Use `askwell init --no-history` to start from now instead. `askwell init --repo <path>` sets up another repo.

### `report` options

| Option | Meaning |
|---|---|
| `--repo <path>` | Report on another repo instead of the current one. Accepts relative paths and subfolders (see below) |
| `--agent <id>` | Only prompts from `claude-code`, `copilot` or `cursor` |
| `--since <when>` | Only prompts on or after an ISO date (`2026-10-01`) or within the last N days (`7d`) |
| `--limit <n>` | How many prompts to show (default 10) |
| `--json` | Print machine-readable JSON instead of text |
| `--html <file>` | Write a self-contained HTML report to `<file>` |

`--json` and `--html` cannot be combined. If your filters match nothing, `report` says "No prompts matched the filters." Each prompt shows a short id for `askwell delete`.

### How repos are resolved

A prompt belongs to the git repo of the folder the agent ran in. askwell walks up from that folder to the first one containing `.git` (a folder, or a file for worktrees and submodules). The home folder is never a repo, so a dotfiles repo there doesn't count. No `.git` found means the prompt is not captured.

Inside the repo, sessions started in a subfolder such as `src/app` or an Nx `apps/web` still count for the workspace:

1. The first folder between the session's folder and the git root whose `package.json` is an Angular project (`angular.json`, or `@angular/core` in its dependencies) wins.
2. Otherwise the nearest folder with a `package.json` wins.
3. Otherwise the git root.

`--repo` resolves its argument the same way, so `askwell report --repo .` works from any subfolder.

### Privacy mode

`askwell privacy` shows what you would send to a team server for this repo, and `askwell privacy share` or `askwell privacy private` changes it. Private, the default, sends only summaries. See Team mode above.

### Deleting prompts

```bash
askwell delete 3fa9c2e1 7b01d4aa   # one or more ids, or any unique start of 6+ characters
askwell delete --all               # shows how many prompts would be deleted
askwell delete --all --yes         # deletes them
```

Deleting is permanent. askwell remembers deleted ids, so neither `scan` nor `scan --rebuild` brings them back. The database overwrites deleted rows on disk.

### Exit codes

| Code | Meaning |
|---|---|
| `0` | Success |
| `1` | `scan`: at least one adapter reported an error (the summary is still printed). `doctor`: a problem was found. `init`, `report`, `delete`: not inside a git repo, or askwell is not set up there. Any command: an I/O error such as an unwritable `--html` path, shown as `askwell: <message>` |
| `2` | Invalid usage, such as an unknown command or bad option, or `delete` ids that match no prompt or several |

## What gets skipped

Noise is dropped at import: empty turns, slash-command output, injected system notifications, interruptions and terminal escape sequences. Long pastes that start with an H1 title (`# Something`) and are over 1500 characters are treated as skill or prompt templates, not your own prompts, and are skipped.

## What gets redacted

Before anything is stored, askwell replaces secrets with `[REDACTED]` in prompts and follow-ups, so rule findings never contain them either. For key/value pairs and URLs only the secret part is replaced (`password=[REDACTED]`, `postgres://app:[REDACTED]@db`).

- Private key blocks
- AWS access key ids; GitHub, npm, Slack, Anthropic, OpenAI-style, Google API and Stripe keys; JWTs; `Bearer` and `Basic` auth tokens
- Passwords in URLs (`scheme://user:password@host`, also with an empty user: `redis://:password@host`)
- Values of secret-looking keys (`password`, `secret`, `token`, `api_key`, `client_secret`, `authToken`, …). Quoted values are replaced, unless they already contain `[REDACTED]` (see the limits below). An unquoted value after `=` is replaced up to the next whitespace (`DB_PASSWORD=p4ss;w0rd!x`). An unquoted value after `:` is replaced only if it looks like a secret (has a digit or punctuation, is 16+ characters, or is high entropy), so prose like `password: reset flow is broken` is left alone. `auth` on its own is not a secret key (`Auth: users cannot log in`). Code such as `token = inject(Token)`, `token: string`, `token = await fetchToken()` or `token: this.token` is left alone: an unquoted value is not replaced when it starts with a code keyword followed by a word boundary (`new`, `await`, `this`, `typeof`, `function`, `async`, `string`, `number`, `boolean`, `any`, `unknown`, `never`, `void`, `null`, `undefined`, `object`, `true`, `false`) or looks like a call (`name(`)
- Values of 8+ characters from the repo's `.env` and `.env.*` files, when the key looks secret (the words above, or a name ending in `_KEY`, `_TOKEN`, `_SECRET`, `_PASSWORD`, `_PASS` or `_PWD`) or the value is high entropy. They are replaced only as whole tokens, so `NODE_ENV=development` never touches the word "development". `.env.example`, `.env.sample` and `.env.template` are skipped
- Long random-looking strings (24+ characters mixing letters and digits, high entropy)

Limits: hex-only secrets are not caught by the random-string check, a secret split across lines is not found, and a short all-letter secret after `:` (`password: hunter`) is not caught. `Bearer` and `Basic` tokens made only of letters are not caught either (`Authorization: Bearer QwErTyUiOpAsDfGhJkLzXcVbNm`), because those rules need a digit or punctuation to tell a token from prose such as "Bearer token". Because of the code exception, an unquoted secret that starts with one of those keywords is kept (`password=true-12345`); quoted, it is replaced. A value that already contains `[REDACTED]` is kept whole, so the rest of it stays (`password="hunter2x[REDACTED]"` keeps `hunter2x`). If redaction fails for a prompt, the prompt is not stored.

## What it checks

| Rule | Fires when |
|---|---|
| `gen/vague-request` | The prompt is under 5 words (short replies like "yes", "continue" or "option 2" are exempt) |
| `gen/no-target` | A change request names no file or symbol |
| `gen/no-acceptance` | A change request has no success criterion |
| `gen/repeated-correction` | You corrected the agent 2+ times |
| `ng/control-flow` | You ask for `*ngIf`/`*ngFor` on Angular 17+ in a repo that already uses `@if`/`@for` |
| `ng/standalone` | You mention NgModules (`NgModule`, `*.module.ts`, `declarations: [...]`) in a standalone app |
| `ng/signal-io` | You ask for `@Input`/`@Output`/`EventEmitter` on Angular 17.1+ in a repo that already uses signals |
| `ng/inject-fn` | You ask for constructor injection on Angular 14+ |
| `ng/zoneless` | You mention NgZone or `detectChanges` in a zoneless app |
| `ng/forms-kind` | You ask for a form without naming the forms API |
| `ng/test-runner` | You name a different test runner than the project uses |
| `ng/version-unstated` | You use Angular terms without stating a version |

The `ng/*` rules only run in Angular projects; the `gen/*` rules run in every repo.

Prompts that ask to migrate away from a legacy API ("migrate", "convert", "replace", "remove", "refactor", "upgrade", "instead of") are not flagged by `ng/control-flow`, `ng/signal-io`, `ng/inject-fn`, `ng/zoneless` or `ng/test-runner`, since naming the old API is the point.

## Where data lives

| Path | Holds | Override |
|---|---|---|
| `<repo>/.askwell/data/askwell.db` | That repo's prompts, findings, deleted ids, reviews, hints and suggestions. Git-ignored | — |
| `~/.askwell/credentials.json` | Team server sign-ins (GitHub tokens), readable only by you | `ASKWELL_HOME` |
| `~/.askwell/state.db` | Which agent log files were read and which repos they fed, and adapter status. No prompt text | `ASKWELL_HOME` |
| Agent logs under `~` | Read only | `ASKWELL_AGENT_HOME` |

## Deployment

The CLI, the plugin and the local dashboard run on each developer's machine and need no deployment. The local
dashboard only listens on 127.0.0.1.

For team mode, you host two parts yourself:
- **The team server** (`askwell-server` Docker image, with Postgres).
- **The team dashboard** (`askwell-dashboard` Docker image, or the static build on any static host such as Cloudflare).

```bash
cp .env.example .env       # then edit .env and fill in the required values (see the Docker and Postgres guide)
docker compose up -d --build   # server, dashboard and Postgres on one machine
```

- [Docker and Postgres](packages/docs/src/content/docs/self-hosting/docker.md): GitHub OAuth app, settings, HTTPS, backups and upgrading.
- [Team dashboard on Cloudflare](packages/docs/src/content/docs/self-hosting/cloudflare.md): the team dashboard on Cloudflare.

## Roadmap

See `docs/superpowers/specs/2026-12-09-ngcoach-v2-design.md`. Next:

- The first published release: npm, the plugin marketplace and GHCR images ([Releasing](packages/docs/src/content/docs/contributing/releasing.md))
