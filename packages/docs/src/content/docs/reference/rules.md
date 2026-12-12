---
title: Rules
description: What askright checks in each prompt.
sidebar:
  order: 2
---

| Rule | Fires when |
|---|---|
| `gen/vague-request` | The prompt is under 5 words (short replies like "yes", "continue" or "option 2" are exempt) |
| `gen/no-target` | A change request names no file or symbol |
| `gen/no-acceptance` | A change request has no success criterion |
| `gen/repeated-correction` | You corrected the agent 2+ times |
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
