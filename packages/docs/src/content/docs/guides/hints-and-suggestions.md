---
title: Hints and AGENTS.md suggestions
description: Let your Claude Code session review your prompts and suggest AGENTS.md lines.
sidebar:
  order: 3
---

In Claude Code, run **`/askright:review`**. Your current Claude session reads your recent redacted prompts with `askright review export` and looks for patterns, then stores:

- a short summary
- hints for you
- lines for `AGENTS.md` that would stop the agent needing the same corrections again
- rewrites of a few of your weakest prompts: the same request, written the way it should have been asked. They show as **Try instead** on the dashboard's History page and in `askright report`, and stay on your machine

These go through `askright review save`. Nothing is sent anywhere else, and no extra API key is needed.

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
