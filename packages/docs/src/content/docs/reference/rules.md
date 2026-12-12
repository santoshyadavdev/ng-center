---
title: Rules
description: What askright checks in each prompt.
sidebar:
  order: 2
---

| Rule | Fires when |
|---|---|
| `gen/vague-request` | The prompt is under 5 words (short replies like "yes", "continue" or "option 2" are exempt) |
| `gen/no-target` | A change request (add, fix, update, remove, rename, move, …) names no file or symbol |
| `gen/no-acceptance` | A change request has no success criterion |
| `gen/repeated-correction` | You corrected the agent 2+ times |
| `gen/fix-without-error` | You say something fails, is broken or shows an error, but paste no error message, output or code |
| `gen/multiple-tasks` | One prompt asks for 3 or more separate changes (`info`) |
| `ng/control-flow` | You ask for `*ngIf`/`*ngFor` on Angular 17+ in a repo that already uses `@if`/`@for` |
| `ng/standalone` | You mention NgModules (`NgModule`, `*.module.ts`, `declarations: [...]`) in a standalone app |
| `ng/signal-io` | You ask for `@Input`/`@Output`/`EventEmitter` on Angular 17.1+ in a repo that already uses signals |
| `ng/inject-fn` | You ask for constructor injection on Angular 14+ |
| `ng/zoneless` | You mention NgZone or `detectChanges` in a zoneless app |
| `ng/forms-kind` | You ask for a form without naming the forms API |
| `ng/test-runner` | You name a different test runner than the project uses |
| `ng/version-unstated` | You use Angular terms without stating a version |

The `ng/*` rules only run in Angular projects; the `gen/*` rules run in every repo.

Prompts that ask to migrate away from a legacy API ("migrate", "convert", "replace", "remove", "refactor", "upgrade", "instead of") are not flagged by `ng/control-flow`, `ng/signal-io`, `ng/inject-fn`, `ng/zoneless` or `ng/test-runner`, since naming the old API is the point.

## How prompts are scored

Each prompt gets a score; higher means more worth improving, and 0 means nothing to improve. It adds:

- 2 for each follow-up correction
- 2 for each time you stopped the agent: pressing Esc, or rejecting one of its actions. Read from Claude Code, Codex and Copilot CLI logs; Grok Build doesn't record stops
- 1 for each `warn` finding (`info` findings don't count)
- 2 if the prompt was retried (corrected or stopped) or got no reply

Prompts imported before stops were counted show none until you run `askright scan --rebuild`.
