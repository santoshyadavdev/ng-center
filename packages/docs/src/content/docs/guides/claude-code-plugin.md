---
title: Claude Code plugin
description: Capture each prompt the moment you send it in Claude Code.
sidebar:
  order: 1
---

The `ngcoach` Claude Code plugin saves each prompt the moment you send it, instead of waiting for `ngcoach scan`. After Claude replies, it reads the session log to add your follow-up corrections. It only acts in repos where you ran `ngcoach init`, and it never blocks or changes a prompt.

```bash
# in Claude Code
/plugin marketplace add santoshyadavdev/ng-center
/plugin install ngcoach@ngcoach
```

The plugin calls the `ngcoach` CLI, so [install that too](/getting-started/install/), or add it as a devDependency of the repo (`pnpm add -D ngcoach`). The plugin looks in the repo's `node_modules` first, then on your PATH. If it can't find ngcoach, it does nothing.

The first time a prompt is captured in a repo, you see a short notice saying what is stored and how to delete it. Problems are written to `.ngcoach/data/hook.log` instead of your terminal.

## Turn it on for a whole repo

To turn the plugin on for everyone who opens a repo, commit this to `.claude/settings.json`:

```json
{
  "extraKnownMarketplaces": {
    "ngcoach": { "source": { "source": "github", "repo": "santoshyadavdev/ng-center" } }
  },
  "enabledPlugins": { "ngcoach@ngcoach": true }
}
```

Each teammate still runs `ngcoach init` and installs the CLI; nothing is captured for them until they do.

## Updating

Run `/plugin marketplace update ngcoach` in Claude Code.
