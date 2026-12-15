---
title: Install
description: Install the askright CLI from npm or build it from source.
sidebar:
  order: 1
---

:::tip
Your coding agent can do all of this for you: see [Let your agent set it up](/getting-started/agent-setup/).
:::

## Requirements

Running askright needs Node.js 22.13 or newer (it uses the built-in `node:sqlite`).

Building it from source needs more, because the Angular CLI that builds the dashboard supports only Node.js 22.22.3+, 24.15+ or 26+. The workspace's `engines` field says the same.

## From npm

From the first release (0.3.0) on:

```bash
npm install -g askright
```

## From source

Before the first release, or to try unreleased changes, build it from a clone:

```bash
pnpm install && pnpm build                 # builds the dashboard, then the CLI
cd packages/askright && pnpm link --global   # puts `askright` on your PATH
```

Or skip the link and run `node packages/askright/dist/bin.js <command>` from the clone.

To capture prompts as you type them in Claude Code, also install the [Claude Code plugin](/guides/claude-code-plugin/).
