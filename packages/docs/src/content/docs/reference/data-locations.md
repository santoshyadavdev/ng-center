---
title: Where data lives
description: Files askwell reads and writes, and how to move them.
sidebar:
  order: 4
---

| Path | Holds | Override |
|---|---|---|
| `<repo>/.askwell/data/askwell.db` | That repo's prompts, findings, deleted ids, reviews, hints and suggestions. Git-ignored | — |
| `<repo>/.askwell/data/hook.log` | Problems the Claude Code plugin ran into | — |
| `<repo>/.askwell/team.json` | Team server address, committed for team mode | — |
| `~/.askwell/credentials.json` | Team server sign-ins (GitHub tokens), readable only by you | `ASKWELL_HOME` |
| `~/.askwell/state.db` | Which agent log files were read and which repos they fed, and adapter status. No prompt text | `ASKWELL_HOME` |
| Agent logs under `~` | Read only | `ASKWELL_AGENT_HOME` |
