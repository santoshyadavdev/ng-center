---
title: Hints and AGENTS.md suggestions
description: Let your Claude Code session review your prompts and suggest AGENTS.md lines.
sidebar:
  order: 3
---

In Claude Code, run **`/askwell:review`**. Your current Claude session reads your recent redacted prompts with `askwell review export` and looks for patterns, then stores:

- a short summary
- hints for you
- lines for `AGENTS.md` that would stop the agent needing the same corrections again

These go through `askwell review save`. Nothing is sent anywhere else, and no extra API key is needed.

```bash
askwell digest            # shows the latest hints and how many suggestions are waiting
askwell suggest           # go through suggestions: y adds the line to AGENTS.md, n rejects it
askwell suggest list      # or approve/reject by number: askwell suggest approve 3
```

askwell also suggests a line itself when an Angular rule fires in 3 or more prompts within 30 days, for example "use `@if`/`@for`".

- Approved lines go under a `## Learned from askwell` heading in `AGENTS.md`. askwell never edits `CLAUDE.md`.
- A line that is already in the file is never added twice.
- You can also approve and reject suggestions on the dashboard's **Suggestions** page.
- Review and commit `AGENTS.md` yourself.
