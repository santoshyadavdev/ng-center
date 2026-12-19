# Set up askright (instructions for AI coding agents)

You are an AI coding agent. The user asked you to set up askright in their repo. Follow these steps in order. Run the commands yourself; stop and ask the user only where a step says so.

askright reads the user's local prompt history from Claude Code, GitHub Copilot CLI, Grok Build and Codex, and coaches them on how to prompt better. Everything stays on their machine unless they join a team server.

## Before you start

- Work in the folder the user opens their coding agent in (usually your current folder), not necessarily the git root. If it is not inside a git repo, stop and ask which repo to use. Note the folder (`pwd`): every askright command below runs there, never in another folder.
- askright files prompts under the project that folder belongs to: the nearest folder already set up with `askright init`, else the nearest workspace root (a `package.json` folder with a workspace config or lockfile), else the nearest `package.json` folder between it and the git root, otherwise the git root. In a monorepo that is usually the workspace root, but it can be a package such as `apps/web`; prompts from a project that is not set up are skipped. If the user starts agents in more than one package, ask which ones they want captured, run `askright doctor` from each one and note its `repo:` line. Packages that show the same `repo:` path are one project: run `askright init` once for each distinct path, from inside it, never once per package.
- Check Node.js: `node --version` must be 22.13 or newer. If it is older, stop and tell the user. Do not install or switch Node versions for them.
- Find out if this is team mode: if `.askright/team.json` exists in the repo, or the user gave you a team server URL, also do the "Team mode" section at the end. In team mode, before you run `askright init` or install the plugin, show the user the server URL (from `.askright/team.json` or their message) and what will be sent to it (see step 5), and go on only if they agree. Setting up capture can start sending data to that server.

## 1. Install the CLI

Check first: `command -v askright`. If it prints a path, skip to step 2.

Otherwise install it globally:

```bash
npm install -g askright
```

If that fails with a 404 (askright is not on npm yet), tell the user and offer to build it from source instead. Only do this if they agree:

```bash
git clone https://github.com/santoshyadavdev/askright ~/askright-src
(cd ~/askright-src && pnpm install && pnpm build && cd packages/askright && pnpm link --global)
```

The parentheses keep your shell in the user's folder. Before step 2, check that `pwd` still prints the folder you noted.

Building from source needs Node.js 22.22.3+, 24.15+ or 26+, and pnpm.

If the user would rather keep it per repo, `pnpm add -D askright` (or the npm/yarn equivalent) also works. Then run it as `pnpm exec askright` in the steps below.

## 2. Set up the repo

First run `askright doctor`: its `repo:` line shows the project askright will set up from this folder. Tell the user that path, especially if it is not the git root. Paths below such as `.askright/data/` are inside that project.

Run `askright init` exactly once, with every option it needs in that one call. Running it again without `--no-history` throws away the user's "only new prompts" choice, and running it again with `--no-history` moves the starting point to now.

- If `.askright/data/askright.db` exists, the repo is already set up: skip this step. Do not run `init` again, not even to add a team server; see Team mode. Exception: if `.askright/team.json` exists but `.claude/settings.json` does not enable `askright@askright`, an earlier team setup stopped halfway. Do not skip silently; stop and tell the user (see Team mode).
- If `.askright/data/` exists but `askright.db` does not, an earlier `init` was interrupted. Ask the user whether they wanted earlier prompts imported before you run `init`.
- Otherwise run:

```bash
askright init
```

Add `--no-history` if the user said they only want prompts from now on. Add `--team <url>` if this is the first team setup (see Team mode). For example: `askright init --no-history --team <url>`.

This creates `.askright/data/` (the local database) and adds it to `.gitignore`. Without `--no-history`, the next scan also imports prompts the user wrote in this repo before.

If `init` prints an error, stop and report it. Do not run it again yourself: it may already have created the database (and `.askright/team.json`), and running it again replaces the history choice.

Do not commit anything in this step. `.gitignore` changed; tell the user so they can commit it.

## 3. Install the Claude Code plugin (only if the user uses Claude Code)

The plugin captures each prompt as it is sent. Try the CLI form:

```bash
claude plugin marketplace add santoshyadavdev/askright
claude plugin install askright@askright
```

If the `claude` command is not available, or these subcommands are not supported, tell the user to run these two lines inside Claude Code themselves:

```
/plugin marketplace add santoshyadavdev/askright
/plugin install askright@askright
```

Do not edit the user's global `~/.claude/settings.json` to enable the plugin.

## 4. Check it worked

```bash
askright doctor
askright privacy
```

`doctor` exits with code 1 if it found a problem. It can exit 0 even when the repo is not set up, so also check that its `repo:` line names the path you noted and shows a `database:` line, not "not set up". Read its output, fix what you can, and tell the user about the rest. `privacy` prints the sharing mode saved for this repo (it may have been set before you started); do not change it.

Then import prompts:

```bash
askright scan
```

`scan` reads all of the user's local agent history and updates every repo on this machine where askright is set up, not only this one. It stays on the machine and sends nothing. Tell the user this and run it only if they agree. If they don't, skip it: they can run `askright scan` later, and the Claude Code plugin captures new prompts anyway.

## 5. Tell the user what changed

Keep it short:

- askright is installed and set up for this repo; prompts are stored in `.askright/data/`.
- What leaves the machine, from the output of `askright privacy`: with no team server, nothing. With a team server in `private` mode, only summaries (counts, scores, findings) go to that server. In `share` mode, redacted prompt text also goes to it, along with the user's pending and approved `AGENTS.md` suggestion lines (without their reasons). Name removal in shared text is best effort: askright replaces names it knows (the user's git name and email, GitHub login, organization members) and some patterns such as "ask Priya", so other names can still be sent. Name the server from `.askright/team.json`.
- `.gitignore` gained `.askright/data/` (not committed by you).
- Whether the Claude Code plugin is installed, or the two commands they still need to run.
- What to try next: `askright report` for the prompts most worth improving, `askright dashboard` for the dashboard, `/askright:review` in Claude Code for hints and `AGENTS.md` suggestions, and `askright hints on` for a short hint after weak prompts.

Do not turn on hints, change privacy settings or delete anything unless the user asks.

## Team mode

Only do this if `.askright/team.json` exists or the user gave you a team server URL.

### If the repo is not connected yet (the person setting it up for the team)

Use the URL the user gave you. Never guess one.

If askright is not set up in this repo yet, connect it in the same single `init` call as step 2 (keep `--no-history` if the user asked for it):

```bash
askright init --team <url>
```

This writes `.askright/team.json` and `.claude/settings.json` (which turns the plugin on for everyone who opens the repo in Claude Code). Show the user both files and ask before committing them.

If askright is already set up here (`.askright/data/askright.db` exists), do not run `init --team`. Running `init` again replaces the saved history choice: without `--no-history` it imports all earlier prompts, and with it the starting point moves to now. Stop and tell the user that; let them decide whether to run `askright init --team <url>` themselves.

If `init --team` failed with `.claude/settings.json is not valid JSON`, the database and `.askright/team.json` were written but the plugin was not turned on for the team. Tell the user: they fix that file, then run `askright init --team <url>` again themselves, which replaces the saved history choice (add `--no-history` to start from now).

### Every developer

1. Do steps 1 to 4 above, with plain `askright init` (plus `--no-history` if asked). It picks up the committed `.askright/team.json`.
2. Sign-in needs the user: `askright login` opens GitHub in their browser. Tell them to run it themselves. Do not try to complete the sign-in for them.
3. Do not change the privacy mode. Report what `askright privacy` printed: `private` (the default) sends only daily summaries; `share` also sends redacted prompt text and `AGENTS.md` suggestion lines, with name removal that is best effort. Only run `askright privacy share` or `askright privacy private` if the user explicitly asks.
4. After they have signed in, `askright sync` sends data now. Otherwise it is sent automatically.

Full docs: https://askright.dev
