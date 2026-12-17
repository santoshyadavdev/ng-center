---
title: Privacy and deleting prompts
description: Choose what goes to a team server and delete prompts for good.
sidebar:
  order: 6
---

## Privacy mode

`askright privacy` shows what you would send to a team server for this repo, and `askright privacy share` or `askright privacy private` changes it. Private, the default, sends only summaries. See [Team mode](/guides/team-mode/).

Without a team server, nothing ever leaves your machine. The one opt-in exception is `askright skills --online`, which sends a few keywords per group (never prompt text) to search for a public skill and prints each search first; see [Public skills](/guides/skills/#public-skills---online). Secrets are replaced before anything is stored; see [Redaction and skipped input](/reference/redaction/).

## Deleting prompts

```bash
askright delete 3fa9c2e1 7b01d4aa   # one or more ids, or any unique start of 6+ characters
askright delete --all               # shows how many prompts would be deleted
askright delete --all --yes         # deletes them
```

Deleting is permanent. askright remembers deleted ids, so neither `scan` nor `scan --rebuild` brings them back. The database overwrites deleted rows on disk. In team mode, the deletion reaches the server at the next successful sync.
