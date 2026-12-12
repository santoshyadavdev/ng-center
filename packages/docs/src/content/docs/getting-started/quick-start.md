---
title: Quick start
description: Set up a repo, import prompts and read your first report.
sidebar:
  order: 2
---

```bash
cd my-app
askwell init              # set up this repo (once)
askwell scan              # import new prompts (incremental)
askwell report            # this repo's top 10 prompts worth improving
askwell report --since 7d
askwell report --html report.html
askwell delete 3fa9c2e1   # permanently delete a prompt (id from report)
askwell doctor            # check this repo's setup and which agents were found
```

`askwell scan --rebuild` re-imports everything, for example after upgrading askwell. Deleted prompts stay deleted.

## Set up a repo

`askwell init` creates `.askwell/data/` in the repo, holding its database, and adds `.askwell/data/` to `.gitignore`. Only repos where you ran `init` get prompts; `scan` drops prompts from other repos and from folders outside any git repo, and shows how many it dropped.

By default the next `scan` also imports prompts you wrote in that repo before running `init`. Use `askwell init --no-history` to start from now instead. `askwell init --repo <path>` sets up another repo.

## Next steps

- [Capture prompts automatically](/guides/claude-code-plugin/) in Claude Code.
- Open the [dashboard](/guides/dashboard-and-digest/).
- Get [hints and AGENTS.md suggestions](/guides/hints-and-suggestions/) with `/askwell:review`.
