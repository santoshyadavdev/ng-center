# Set up askright (instructions for AI coding agents)

You are an AI coding agent. The user asked you to set up askright in their repo. Follow these steps in order. Run the commands yourself; stop and ask the user only where a step says so.

askright reads the user's local prompt history from Claude Code, GitHub Copilot CLI, Grok Build and Codex, and coaches them on how to prompt better. Everything stays on their machine unless they join a team server.

## Before you start

- Work in the root of the user's git repo. If the current folder is not inside a git repo, stop and ask which repo to use. Note its path (`git rev-parse --show-toplevel`): every askright command below runs there, never in another folder.
- Check Node.js: `node --version` must be 22.13 or newer. If it is older, stop and tell the user. Do not install or switch Node versions for them.
- Find out if this is team mode: if `.askright/team.json` exists in the repo, or the user gave you a team server URL, also do the "Team mode" section at the end.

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

The parentheses keep your shell in the user's repo. Before step 2, check that `git rev-parse --show-toplevel` still prints the path you noted.

Building from source needs Node.js 22.22.3+, 24.15+ or 26+, and pnpm.

If the user would rather keep it per repo, `pnpm add -D askright` (or the npm/yarn equivalent) also works. Then run it as `pnpm exec askright` in the steps below.

## 2. Set up the repo

Run `askright init` exactly once, with every option it needs in that one call. Running it again without `--no-history` throws away the user's "only new prompts" choice, and running it again with `--no-history` moves the starting point to now.

- If `.askright/data/` already exists, the repo is already set up: skip this step. If it also needs a team server, ask the user before running `init` again (see Team mode).
- Otherwise run:

```bash
askright init
```

Add `--no-history` if the user said they only want prompts from now on. Add `--team <url>` if this is the first team setup (see Team mode). For example: `askright init --no-history --team <url>`.

This creates `.askright/data/` (the local database) and adds it to `.gitignore`. Without `--no-history`, the next scan also imports prompts the user wrote in this repo before.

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

`doctor` exits with code 1 if it found a problem. Read its output, fix what you can, and tell the user about the rest. `privacy` prints the sharing mode saved for this repo (it may have been set before you started); do not change it.

Then import prompts:

```bash
askright scan
```

`scan` reads all of the user's local agent history and updates every repo on this machine where askright is set up, not only this one. It stays on the machine and sends nothing. Tell the user this and run it only if they agree. If they don't, skip it: they can run `askright scan` later, and the Claude Code plugin captures new prompts anyway.

## 5. Tell the user what changed

Keep it short:

- askright is installed and set up for this repo; prompts are stored in `.askright/data/`.
- What leaves the machine, from the output of `askright privacy`: with no team server, nothing. With a team server in `private` mode, only summaries (counts, scores, findings) go to that server. In `share` mode, redacted prompt text with names removed also goes to it. Name the server from `.askright/team.json`.
- `.gitignore` gained `.askright/data/` (not committed by you).
- Whether the Claude Code plugin is installed, or the two commands they still need to run.
- What to try next: `askright report` for the prompts most worth improving, `askright dashboard` for the dashboard, `/askright:review` in Claude Code for hints and `AGENTS.md` suggestions, and `askright hints on` for a short hint after weak prompts.

Do not turn on hints, change privacy settings or delete anything unless the user asks.

## Team mode

Only do this if `.askright/team.json` exists or the user gave you a team server URL.

### If the repo is not connected yet (the person setting it up for the team)

Use the URL the user gave you. Never guess one. Do this as part of step 2, in the same single `init` call (keep `--no-history` if the user asked for it):

```bash
askright init --team <url>
```

This writes `.askright/team.json` and `.claude/settings.json` (which turns the plugin on for everyone who opens the repo in Claude Code). Show the user both files and ask before committing them.

### Every developer

1. Do steps 1 to 4 above, with plain `askright init` (plus `--no-history` if asked). It picks up the committed `.askright/team.json`.
2. Sign-in needs the user: `askright login` opens GitHub in their browser. Tell them to run it themselves. Do not try to complete the sign-in for them.
3. Do not change the privacy mode. Report what `askright privacy` printed: `private` (the default) sends only daily summaries; `share` also sends redacted prompt text. Only run `askright privacy share` or `askright privacy private` if the user explicitly asks.
4. After they have signed in, `askright sync` sends data now. Otherwise it is sent automatically.

Full docs: https://askright.dev
