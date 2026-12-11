---
title: Privacy and deleting prompts
description: Choose what goes to a team server and delete prompts for good.
sidebar:
  order: 5
---

## Privacy mode

`ngcoach privacy` shows what you would send to a team server for this repo, and `ngcoach privacy share` or `ngcoach privacy private` changes it. Private, the default, sends only summaries. See [Team mode](/guides/team-mode/).

Without a team server, nothing ever leaves your machine. Secrets are replaced before anything is stored; see [Redaction and skipped input](/reference/redaction/).

## Deleting prompts

```bash
ngcoach delete 3fa9c2e1 7b01d4aa   # one or more ids, or any unique start of 6+ characters
ngcoach delete --all               # shows how many prompts would be deleted
ngcoach delete --all --yes         # deletes them
```

Deleting is permanent. ngcoach remembers deleted ids, so neither `scan` nor `scan --rebuild` brings them back. The database overwrites deleted rows on disk. In team mode, the deletion reaches the server at the next successful sync.
