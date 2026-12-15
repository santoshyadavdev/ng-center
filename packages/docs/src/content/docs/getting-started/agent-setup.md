---
title: Let your agent set it up
description: Paste one line into Claude Code, Codex, Copilot CLI or Grok Build and it installs and sets up askright for you.
sidebar:
  order: 3
---

Your coding agent can do the whole setup. Open it in the repo you want to coach and paste:

```text
Read https://askright.dev/setup.md and follow it to set up askright in this repo.
```

The agent installs the CLI, runs `askright init`, installs the Claude Code plugin if you use Claude Code, checks the result with `askright doctor`, and tells you what changed. It commits nothing.

It stops and asks you when:

- Node.js is older than 22.13 (it won't change your Node version)
- askright has to be built from source
- the Claude Code plugin has to be installed with `/plugin` commands it can't run itself
- before `askright scan`, which also updates other repos on your machine where askright is set up

## Team mode

If the repo already has `.askright/team.json`, the same line also connects it to your team server. The agent shows you the server and what will be sent before it sets anything up. Two steps stay with you:

- **Signing in.** `askright login` opens GitHub in your browser; the agent asks you to run it.
- **Sharing prompts.** The agent never changes your privacy mode; it tells you what `askright privacy` says. `private`, the default, sends only daily summaries. `share` also sends redacted prompts and your `AGENTS.md` suggestion lines; names are removed where askright finds them, which can miss some. Run `askright privacy share` yourself if you want that.

To connect a repo for the first time, give the agent your server's URL:

```text
Read https://askright.dev/setup.md and set up askright in this repo with the team server https://askright.example.com.
```

It runs `askright init --team <url>` and asks before committing `.askright/team.json` and `.claude/settings.json`. If askright is already set up in the repo, the agent stops instead: running `init` again would replace your earlier choice about importing old prompts, so you decide.

## What the agent reads

[`setup.md`](https://askright.dev/setup.md) is plain Markdown written for agents. Read it first if you want to see exactly what will run.
