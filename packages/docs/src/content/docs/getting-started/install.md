---
title: Install
description: Install the askwell CLI from npm or build it from source.
sidebar:
  order: 1
---

## Requirements

Running askwell needs Node.js 22.13 or newer (it uses the built-in `node:sqlite`).

Building it from source needs more, because the Angular CLI that builds the dashboard supports only Node.js 22.22.3+, 24.15+ or 26+. The workspace's `engines` field says the same.

## From npm

From the first release (0.3.0) on:

```bash
npm install -g askwell
```

## From source

Before the first release, or to try unreleased changes, build it from a clone:

```bash
pnpm install && pnpm build                 # builds the dashboard, then the CLI
cd packages/askwell && pnpm link --global   # puts `askwell` on your PATH
```

Or skip the link and run `node packages/askwell/dist/bin.js <command>` from the clone.

To capture prompts as you type them in Claude Code, also install the [Claude Code plugin](/guides/claude-code-plugin/).
