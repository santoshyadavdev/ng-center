---
title: Claude Code plugin
description: Capture each prompt the moment you send it in Claude Code.
sidebar:
  order: 1
---

The `askright` Claude Code plugin saves each prompt the moment you send it, instead of waiting for `askright scan`. After Claude replies, it reads the session log to add your follow-up corrections. It only acts in repos where you ran `askright init`, and it never blocks or changes a prompt.

```bash
# in Claude Code
/plugin marketplace add santoshyadavdev/askright
/plugin install askright@askright
```

The plugin calls the `askright` CLI, so [install that too](/getting-started/install/), or add it as a devDependency of the repo (`pnpm add -D askright`). The plugin looks in the repo's `node_modules` first, then on your PATH. If it can't find askright, it does nothing.

The first time a prompt is captured in a repo, you see a short notice saying what is stored and how to delete it. Problems are written to `.askright/data/hook.log` instead of your terminal.

To get a short hint right after you send a prompt that breaks a `warn` rule, turn on hints for the repo:

```bash
askright hints on    # askright hints off to stop; askright hints shows the setting
```

The hint names at most two problems and how to fix them next time. Only you see it: the prompt Claude gets is unchanged, and nothing is blocked. Hints are off by default and set per developer, per repo.

## Turn it on for a whole repo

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

## Updating

Run `/plugin marketplace update askright` in Claude Code.
