---
description: Review how you prompt in this repo and get hints plus AGENTS.md suggestions from askright
argument-hint: "[--since 7d] [--limit 50]"
allowed-tools: Bash(askright review export:*), Bash(askright review save:*), Bash(npx askright review export:*), Bash(npx askright review save:*)
---

You are reviewing how the developer writes prompts for AI coding agents in this repository, using data from askright.

1. Run `askright review export $ARGUMENTS`. If `askright` is not found, run `npx askright review export $ARGUMENTS` instead and use `npx askright` for step 3 too. If it says askright is not set up, tell the developer to run `askright init` and stop.
2. Read the JSON. `prompts` are the developer's recent prompts, weakest first, already redacted. Each has rule `findings`, `followUps` (corrections the developer had to make) and an `outcome`. `profile` describes the project. `agentsMd` is the current AGENTS.md.
   - Look for patterns across prompts, not one-off issues: missing context the developer keeps adding in follow-ups, vague requests, missing acceptance criteria, framework conventions the agent keeps getting wrong.
   - Hints are for the developer: concrete, kind, and actionable ("Name the component file you want changed, e.g. ..."). At most 5 unless there are clearly more distinct problems. Reference the prompt `id`s that show each problem.
   - AGENTS.md suggestions are instructions for the coding agent that would remove a recurring correction, for example a project convention the agent keeps missing. Only suggest lines that are supported by several prompts or follow-ups, are not already covered by `agentsMd`, and are true for this project. It is fine to suggest none.
   - Rewrites show the developer a better way to ask, using their own prompt. Pick up to 5 of the weakest prompts that show the problems in your hints, and rewrite each one the way it should have been written: same request, plus what was missing (the file or symbol, the error output, the success criterion, the project convention the follow-ups had to add). Keep the developer's voice and keep it short. Never invent details: when something only the developer knows is missing, leave a placeholder such as `<paste the error>`.
   - Never copy secrets, personal names or `[REDACTED]` values into your output.
3. Save the result by piping exactly this JSON shape to `askright review save` (use a quoted heredoc so nothing is expanded):

   ```bash
   askright review save <<'ASKRIGHT_REVIEW'
   {"summary": "...", "hints": [{"text": "...", "promptIds": ["..."]}], "agentsMd": [{"line": "...", "reason": "..."}], "rewrites": [{"promptId": "...", "text": "..."}]}
   ASKRIGHT_REVIEW
   ```

   If it reports a shape error, fix the JSON and save again.
4. Tell the developer, briefly: the summary, the hints as a short list, and how many AGENTS.md suggestions are waiting. Then check what `askright review save` printed:
   - If it says "Saved review with … and N rewrite(s)" with N above 0, show one rewrite as an example (original, then the rewrite) and say the others are on the History page of `askright dashboard` and in `askright report`.
   - If it does not mention rewrites at all, the installed askright is too old to store them: say so, and that updating askright (`npm install -g askright@latest`) and running `/askright:review` again will save them. Do not say rewrites were saved. They approve suggestions with `askright suggest` in a terminal or on the Suggestions page of `askright dashboard`. Do not edit AGENTS.md yourself.
