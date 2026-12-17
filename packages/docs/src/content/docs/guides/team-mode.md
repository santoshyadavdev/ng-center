---
title: Team mode
description: Share summaries, and optionally redacted prompts, with a self-hosted team server.
sidebar:
  order: 5
---

A team can run its own askright server (Node and Postgres; see [Self-hosting](/self-hosting/overview/)) to see trends across developers and repos.

```bash
askright init --team https://askright.example.com   # once per repo; commit .askright/team.json and .claude/settings.json
askright login                                     # once per developer: GitHub sign-in in the browser
askright privacy share                             # optional: also send redacted prompt text, names removed
askright sync                                      # send now (otherwise automatic)
askright suggest --team                            # team AGENTS.md suggestions; y opens a pull request as you
```

## What is sent

In private mode, the default, only daily summaries are sent: counts, scores, findings per rule, and token totals.

In sharing mode, prompts are also sent (each with its token counts), with secrets already redacted and names replaced by `[NAME]`, along with your pending and approved `AGENTS.md` suggestion lines (without their reasons). Name removal is approximate: names are replaced only where they are found, which can miss some. It looks for:

- your git name and email
- your GitHub login, also as an `@` mention
- the names of your organization's members
- names found by a rough pass that looks for patterns such as "ask Priya" or "Dr. …"

## When

The Claude Code plugin sends data after 15 minutes without a new prompt, or 30 minutes after the last send, whichever comes first. If the server can't be reached, data waits and is sent next time.

## Team suggestions

A line becomes a team suggestion when two or more developers in sharing mode have it. Developers in private mode don't contribute lines. Approving one opens a pull request that adds it to `AGENTS.md`, under the approving developer's GitHub account.

## Deleting

Prompts you delete locally are deleted on the server at the next successful sync (run `askright sync` to do it now). Switching to private removes all your prompt text and suggestion lines from the server at the next successful sync. A line that already became a team suggestion stays on the team dashboard, without saying who suggested it, until someone approves or rejects it.

## Who can see it

Only members of the server's GitHub organizations can sign in, and they only see repos they can access on GitHub. The team dashboard never shows who wrote a prompt.
