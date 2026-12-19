<p align="center">
  <img src="packages/docs/src/assets/logo.svg" width="72" height="72" alt="askright logo">
</p>

<h1 align="center">askright</h1>

A coach for the prompts you give AI coding agents, in any repo and any stack.

askright reads your local history from **Claude Code**, **GitHub Copilot CLI**, the **Grok Build** desktop app (formerly Cursor) and **Codex** (the CLI and the desktop app). It finds prompts that led to corrections, retries or vague results, and tells you how to ask better. It works in any git repo, whatever the language or framework, and knows which test runner your project uses.

Everything stays on your machine. askright never sends prompts anywhere. Prompts are stored inside the repo they belong to, with secrets replaced by `[REDACTED]`.

The full documentation is at [askright.dev](https://askright.dev), built from the Astro site in [`packages/docs`](packages/docs/src/content/docs/). Run `pnpm docs:dev` to read it locally.

## Requirements

Running askright needs Node.js 22.13 or newer (it uses the built-in `node:sqlite`).

Building it from source needs more, because the Angular CLI that builds the dashboard supports only Node.js 22.22.3+, 24.15+ or 26+. The workspace's `engines` field says the same.

## Install

**Let your agent do it.** In Claude Code, Codex, Copilot CLI or Grok Build, open your repo and paste:

```text
Read https://askright.dev/setup.md and follow it to set up askright in this repo.
```

It installs the CLI, sets up the repo and the Claude Code plugin, and commits nothing. See [`setup.md`](packages/docs/public/setup.md) for exactly what it runs.

To do it yourself: from the first release (0.3.0) on:

```bash
npm install -g askright
```

Before that, or to try unreleased changes, build it from a clone:

```bash
pnpm install && pnpm build                 # builds the dashboard, then the CLI
cd packages/askright && pnpm link --global   # puts `askright` on your PATH
```

Or skip the link and run `node packages/askright/dist/bin.js <command>` from the clone.

The repo is a pnpm workspace: `packages/askright` is the CLI, `packages/dashboard` is the Angular dashboard, `packages/server` is the team server, `packages/docs` is the documentation site, and `plugin/` is the Claude Code plugin.

## Usage

```bash
cd my-app
askright init              # set up this repo (once)
askright scan              # import new prompts (incremental)
askright report            # this repo's top 10 prompts worth improving
askright report --since 7d
askright report --html report.html
askright delete 3fa9c2e1   # permanently delete a prompt (id from report)
askright doctor            # check this repo's setup and which agents were found
```

`askright scan --rebuild` re-imports everything, for example after upgrading askright. Deleted prompts stay deleted.

### Capture prompts automatically in Claude Code

The `askright` Claude Code plugin saves each prompt the moment you send it, instead of waiting for `askright scan`. After Claude replies, it reads the session log to add your follow-up corrections. It only acts in repos where you ran `askright init`, and it never blocks or changes a prompt.

```bash
# in Claude Code
/plugin marketplace add santoshyadavdev/askright
/plugin install askright@askright
```

The plugin calls the `askright` CLI, so install that too (see Install above), or add it as a devDependency of the repo (`pnpm add -D askright`). The plugin looks in the repo's `node_modules` first, then on your PATH. If it can't find askright, it does nothing.

The first time a prompt is captured in a repo, you see a short notice saying what is stored and how to delete it. Problems are written to `.askright/data/hook.log` instead of your terminal.

To get a short hint right after you send a prompt that breaks a `warn` rule, turn on hints for the repo:

```bash
askright hints on    # askright hints off to stop; askright hints shows the setting
```

The hint names at most two problems and how to fix them next time. Only you see it: the prompt Claude gets is unchanged, and nothing is blocked. Hints are off by default and set per developer, per repo.

To turn the plugin on for everyone who opens a repo, commit this to `.claude/settings.json`:

```json
{
  "extraKnownMarketplaces": {
    "askright": { "source": { "source": "github", "repo": "santoshyadavdev/askright" } }
  },
  "enabledPlugins": { "askright@askright": true }
}
```

Each teammate still runs `askright init` and installs the CLI; nothing is captured for them until they do.

### Dashboard and digest

```bash
askright dashboard          # opens http://127.0.0.1:4517/#token=... for this repo (the link holds a per-run key)
                            # if 4517 is taken, e.g. by another repo's dashboard, it uses the next free port
askright dashboard --port 5000 --no-open
askright digest             # last 24 hours: trend, most frequent issues, hints
askright digest --since 7d --json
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

In Claude Code, run **`/askright:review`**. Your current Claude session reads your recent redacted prompts with `askright review export` and looks for patterns, then stores:
- a short summary
- hints for you
- lines for `AGENTS.md` that would stop the agent needing the same corrections again
- rewrites of a few of your weakest prompts: the same request, written the way it should have been asked. They show as **Try instead** on the dashboard's History page and in `askright report`, and stay on your machine

These go through `askright review save`. Nothing is sent anywhere else.

```bash
askright digest            # shows the latest hints and how many suggestions are waiting
askright suggest           # go through suggestions: y adds the line to AGENTS.md, n rejects it
askright suggest list      # or approve/reject by number: askright suggest approve 3
```

askright also suggests a line itself when `gen/test-runner` fires in 3 or more prompts within 30 days, for example "Unit tests run with Vitest. Do not add another test runner.".
- Approved lines go under a `## Learned from askright` heading in `AGENTS.md`. askright never edits `CLAUDE.md`.
- A line that is already in the file is never added twice.
- You can also approve and reject suggestions on the dashboard's **Suggestions** page.
- Review and commit `AGENTS.md` yourself.

### Team mode

A team can run its own askright server (Node and Postgres; see `packages/server/README.md`) to see trends across developers and repos.

```bash
askright init --team https://askright.example.com   # once per repo; commit .askright/team.json and .claude/settings.json
askright login                                     # once per developer: GitHub sign-in in the browser
askright privacy share                             # optional: also send redacted prompt text, names removed
askright sync                                      # send now (otherwise automatic)
askright suggest --team                            # team AGENTS.md suggestions; y opens a pull request as you
```

- **What is sent.** In private mode, the default, only daily summaries are sent: counts, scores, findings per rule, and token totals. In sharing mode, prompts are also sent (each with its token counts), with secrets already redacted and names replaced by `[NAME]`, along with your pending and approved `AGENTS.md` suggestion lines (without their reasons). Name removal is approximate: names are replaced only where they are found, which can miss some. It looks for:
  - your git name and email
  - your GitHub login, also as an `@` mention
  - the names of your organization's members
  - names found by a rough pass that looks for patterns such as "ask Priya" or "Dr. …"
- **When.** The Claude Code plugin sends data after 15 minutes without a new prompt, or 30 minutes after the last send, whichever comes first. If the server can't be reached, data waits and is sent next time.
- **Team suggestions.** A line becomes a team suggestion when two or more developers in sharing mode have it. Developers in private mode don't contribute lines.
- **Deleting.** Prompts you delete locally are deleted on the server at the next successful sync (run `askright sync` to do it now). Switching to private removes all your prompt text and suggestion lines from the server at the next successful sync. A line that already became a team suggestion stays on the team dashboard, without saying who suggested it, until someone approves or rejects it.
- **Who can see it.** Only members of the server's GitHub organizations can sign in, and they only see repos they can access on GitHub. The team dashboard never shows who wrote a prompt.

### Set up a repo

`askright init` creates `.askright/data/` in the repo, holding its database, and adds `.askright/data/` to `.gitignore`. Only repos where you ran `init` get prompts; `scan` drops prompts from other repos and from folders outside any git repo, and shows how many it dropped.

By default the next `scan` also imports prompts you wrote in that repo before running `init`. Use `askright init --no-history` to start from now instead. `askright init --repo <path>` sets up another repo.

### `report` options

| Option | Meaning |
|---|---|
| `--repo <path>` | Report on another repo instead of the current one. Accepts relative paths and subfolders (see below) |
| `--agent <id>` | Only prompts from `claude-code`, `copilot`, `cursor` (Grok Build) or `codex` |
| `--since <when>` | Only prompts on or after an ISO date (`2026-10-01`) or within the last N days (`7d`) |
| `--limit <n>` | How many prompts to show (default 10) |
| `--json` | Print machine-readable JSON instead of text |
| `--html <file>` | Write a self-contained HTML report to `<file>` |

`--json` and `--html` cannot be combined. If your filters match nothing, `report` says "No prompts matched the filters." Each prompt shows a short id for `askright delete`.

### How repos are resolved

A prompt belongs to the git repo of the folder the agent ran in. askright walks up from that folder to the first one containing `.git` (a folder, or a file for worktrees and submodules). The home folder is never a repo, so a dotfiles repo there doesn't count. No `.git` found means the prompt is not captured.

Inside the repo, sessions started in a subfolder such as `src/app` or a monorepo's `apps/web` still count for the workspace:

1. The first folder between the session's folder and the git root that is already set up with `askright init` wins, so upgrading askright never moves a repo's prompts.
2. Otherwise the first folder in that range that has a `package.json` and is a workspace root wins. A workspace root has a workspace config (`pnpm-workspace.yaml`, `nx.json`, `turbo.json`, `lerna.json`, `rush.json`), a lockfile (`pnpm-lock.yaml`, `package-lock.json`, `yarn.lock`, `bun.lock`, `bun.lockb`) or a `workspaces` field in its `package.json`.
3. Otherwise the nearest folder with a `package.json` wins.
4. Otherwise the git root.

`--repo` resolves its argument the same way, so `askright report --repo .` works from any subfolder. `askright init` skips rule 1, so running it in a new package creates that package's own database. If the package belongs to a workspace that is already set up, `init` stops without changing anything and prints the command to set the workspace up again.

### Privacy mode

`askright privacy` shows what you would send to a team server for this repo, and `askright privacy share` or `askright privacy private` changes it. Private, the default, sends only summaries. See Team mode above.

### Deleting prompts

```bash
askright delete 3fa9c2e1 7b01d4aa   # one or more ids, or any unique start of 6+ characters
askright delete --all               # shows how many prompts would be deleted
askright delete --all --yes         # deletes them
```

Deleting is permanent. askright remembers deleted ids, so neither `scan` nor `scan --rebuild` brings them back. The database overwrites deleted rows on disk.

### Exit codes

| Code | Meaning |
|---|---|
| `0` | Success |
| `1` | `scan`: at least one adapter reported an error (the summary is still printed). `doctor`: a problem was found. `init`, `report`, `delete`: not inside a git repo, or askright is not set up there. Any command: an I/O error such as an unwritable `--html` path, shown as `askright: <message>` |
| `2` | Invalid usage, such as an unknown command or bad option, or `delete` ids that match no prompt or several |

## What gets skipped

Noise is dropped at import: empty turns, slash-command output, injected system notifications, interruptions and terminal escape sequences. Long pastes that start with an H1 title (`# Something`) and are over 1500 characters are treated as skill or prompt templates, not your own prompts, and are skipped.

From Codex, the context Codex adds by itself (`<environment_context>`, AGENTS.md instructions) and sessions Codex starts for its own sub-agents are skipped. When you attach or paste files, only the text under "My request" is kept, not the file list.

## What gets redacted

Before anything is stored, askright replaces secrets with `[REDACTED]` in prompts and follow-ups, so rule findings never contain them either. For key/value pairs and URLs only the secret part is replaced (`password=[REDACTED]`, `postgres://app:[REDACTED]@db`).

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
| `gen/no-target` | A change request (add, fix, update, remove, rename, move, …) names no file or symbol |
| `gen/no-acceptance` | A change request has no success criterion |
| `gen/repeated-correction` | You corrected the agent 2+ times |
| `gen/fix-without-error` | You say something fails, is broken or shows an error, but paste no error message, output or code |
| `gen/multiple-tasks` | One prompt asks for 3 or more separate changes (`info`) |
| `gen/test-runner` | You name a test runner other than the one the project uses: Vitest, Jest, Mocha or Jasmine/Karma from `package.json`, RSpec or Minitest from the `Gemfile` |

Every rule runs in every repo, whatever the language or framework. `gen/test-runner` only compares runners from the same ecosystem, and stays quiet when askright can't find a runner. Prompts that move away from the other runner toward the project's own are not flagged, since naming the other runner is the point: "remove jest", "replace jest with vitest", "switch from `jest` to `vitest`", "convert the jest specs in `a.test.ts` to vitest", "use vitest instead of jest". Moves the other way ("replace vitest with jest", "switch to jest") and other mentions ("jest tests with vitest mocks", "refactor `cart.ts` and write jest tests") are flagged.

askright 0.3.1 and earlier had Angular-only `ng/*` rules. They were removed; opening an older repo database drops their findings and their AGENTS.md suggestions you hadn't decided yet.

### How prompts are scored

Each prompt gets a score; higher means more worth improving, and 0 means nothing to improve. It adds:

- 2 for each follow-up correction
- 2 for each time you stopped the agent: pressing Esc, or rejecting one of its actions. Read from Claude Code, Codex and Copilot CLI logs; Grok Build doesn't record stops
- 1 for each `warn` finding (`info` findings don't count)
- 2 if the prompt was retried (corrected or stopped) or got no reply

Prompts imported before stops were counted show none until you run `askright scan --rebuild`.

## Where data lives

| Path | Holds | Override |
|---|---|---|
| `<repo>/.askright/data/askright.db` | That repo's prompts, findings, deleted ids, reviews, hints and suggestions. Git-ignored | — |
| `~/.askright/credentials.json` | Team server sign-ins (GitHub tokens), readable only by you | `ASKRIGHT_HOME` |
| `~/.askright/state.db` | Which agent log files were read and which repos they fed, and adapter status. No prompt text | `ASKRIGHT_HOME` |
| Agent logs under `~` | Read only | `ASKRIGHT_AGENT_HOME` |

## Deployment

The CLI, the plugin and the local dashboard run on each developer's machine and need no deployment. The local
dashboard only listens on 127.0.0.1.

For team mode, you host two parts yourself:
- **The team server** (`askright-server` Docker image, with Postgres).
- **The team dashboard** (`askright-dashboard` Docker image, or the static build on any static host such as Cloudflare).

```bash
cp .env.example .env       # then edit .env and fill in the required values (see the Docker and Postgres guide)
docker compose up -d --build   # server, dashboard and Postgres on one machine
```

- [Docker and Postgres](packages/docs/src/content/docs/self-hosting/docker.md): GitHub OAuth app, settings, HTTPS, backups and upgrading.
- [Team dashboard on Cloudflare](packages/docs/src/content/docs/self-hosting/cloudflare.md): the team dashboard on Cloudflare.

## Roadmap

See `docs/superpowers/specs/2026-12-09-ngcoach-v2-design.md`. Next:

- The first published release: npm, the plugin marketplace and GHCR images ([Releasing](packages/docs/src/content/docs/contributing/releasing.md))
