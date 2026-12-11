---
title: Dashboard and digest
description: Browse your prompts in the local dashboard or get a terminal digest.
sidebar:
  order: 2
---

```bash
ngcoach dashboard          # opens http://127.0.0.1:4517/#token=... for this repo (the link holds a per-run key)
ngcoach dashboard --port 5000 --no-open
ngcoach digest             # last 24 hours: trend, most frequent issues, hints
ngcoach digest --since 7d --json
```

## Views

- **Overview**: totals, recent trend and top issues
- **History**: every prompt with its findings, and delete buttons
- **Score over time**: lower is better
- **Recurring mistakes**
- **Repos**
- **Search**: full text
- **Digest**
- **Suggestions**: approve or reject `AGENTS.md` lines

## Security

The dashboard listens on 127.0.0.1 only, and each run uses a new access token, so other websites and other computers can't read your prompts. Stop it with Ctrl+C.
