---
title: Where data lives
description: Files askright reads and writes, and how to move them.
sidebar:
  order: 4
---

| Path | Holds | Override |
|---|---|---|
| `<repo>/.askright/data/askright.db` | That repo's prompts, findings, deleted ids, reviews, hints and suggestions. Git-ignored | — |
| `<repo>/.askright/data/hook.log` | Problems the Claude Code plugin ran into | — |
| `<repo>/.askright/team.json` | Team server address, committed for team mode | — |
| `~/.askright/credentials.json` | Team server sign-ins (GitHub tokens), readable only by you | `ASKRIGHT_HOME` |
| `~/.askright/state.db` | Which agent log files were read and which repos they fed, and adapter status. No prompt text | `ASKRIGHT_HOME` |
| Agent logs under `~` | Read only | `ASKRIGHT_AGENT_HOME` |
