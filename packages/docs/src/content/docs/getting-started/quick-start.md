---
title: Quick start
description: Set up a repo, import prompts and read your first report.
sidebar:
  order: 2
---

```bash
cd my-app
askright init              # set up this repo (once)
askright scan              # import new prompts (incremental)
askright report            # this repo's top 10 prompts worth improving
askright report --since 7d
askright report --html report.html
askright delete 3fa9c2e1   # permanently delete a prompt (id from report)
askright doctor            # check this repo's setup and which agents were found
```

`askright scan --rebuild` re-imports everything, for example after upgrading askright. Deleted prompts stay deleted.

## Set up a repo

`askright init` creates `.askright/data/` in the repo, holding its database, and adds `.askright/data/` to `.gitignore`. Only repos where you ran `init` get prompts; `scan` drops prompts from other repos and from folders outside any git repo, and shows how many it dropped.

By default the next `scan` also imports prompts you wrote in that repo before running `init`. Use `askright init --no-history` to start from now instead. `askright init --repo <path>` sets up another repo.

## Next steps

- [Capture prompts automatically](/guides/claude-code-plugin/) in Claude Code.
- Open the [dashboard](/guides/dashboard-and-digest/).
- Get [hints and AGENTS.md suggestions](/guides/hints-and-suggestions/) with `/askright:review`.
