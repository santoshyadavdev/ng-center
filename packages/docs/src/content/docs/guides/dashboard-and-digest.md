---
title: Dashboard and digest
description: Browse your prompts in the local dashboard or get a terminal digest.
sidebar:
  order: 2
---

```bash
askright dashboard          # opens http://127.0.0.1:4517/#token=... for this repo (the link holds a per-run key)
                            # if 4517 is taken, e.g. by another repo's dashboard, it uses the next free port
askright dashboard --port 5000 --no-open
askright digest             # last 24 hours: trend, most frequent issues, hints
askright digest --since 7d --json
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
