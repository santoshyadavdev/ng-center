---
title: Where data lives
description: Files ngcoach reads and writes, and how to move them.
sidebar:
  order: 4
---

| Path | Holds | Override |
|---|---|---|
| `<repo>/.ngcoach/data/ngcoach.db` | That repo's prompts, findings, deleted ids, reviews, hints and suggestions. Git-ignored | — |
| `<repo>/.ngcoach/data/hook.log` | Problems the Claude Code plugin ran into | — |
| `<repo>/.ngcoach/team.json` | Team server address, committed for team mode | — |
| `~/.ngcoach/credentials.json` | Team server sign-ins (GitHub tokens), readable only by you | `NGCOACH_HOME` |
| `~/.ngcoach/state.db` | Which agent log files were read and which repos they fed, and adapter status. No prompt text | `NGCOACH_HOME` |
| Agent logs under `~` | Read only | `NGCOACH_AGENT_HOME` |
