# askright

Instructions for coding agents working in this repo. Claude Code, Codex, Cursor and Copilot all read this file.

## Frontend work: use Modern Web Guidance

Any HTML, CSS or client-side JS change in `packages/dashboard` (Angular) or `packages/docs` (Astro) must follow [Modern Web Guidance](https://github.com/GoogleChrome/modern-web-guidance).

Before building or changing UI, search for a guide and follow it:

```sh
pnpx modern-web-guidance@latest search "<what you want to build>"
pnpx modern-web-guidance@latest retrieve "<id>"
```

To check for legacy patterns:

```sh
pnpx modern-web-guidance@latest legacy-scan packages/dashboard/src packages/docs/src
```

Not needed for `packages/askright` (CLI), `packages/server`, CI or scripts.

**Browser support:** Baseline Widely available features need no fallback. Newly available features must follow the guide's fallback advice.

## Changelog

A user-facing change (feature, fix users would notice, breaking change) adds a line under `## Unreleased` at the top of `CHANGELOG.md`, in the style of the entries below it. Don't add a version heading: the Release workflow names the section when it releases. Internal refactors, tests and CI need no entry.
