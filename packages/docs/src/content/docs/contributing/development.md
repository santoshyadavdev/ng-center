---
title: Development
description: Workspace layout, building, testing and running the dashboard locally.
sidebar:
  order: 1
---

The repo is a pnpm workspace:

| Path | What it is |
|---|---|
| `packages/askright` | The CLI (npm package `askright`) |
| `packages/dashboard` | The Angular dashboard, used locally by `askright dashboard` and as the team dashboard |
| `packages/server` | The team server (Node and Postgres) |
| `packages/docs` | This site (Astro Starlight) |
| `plugin/` | The Claude Code plugin |

Building needs Node.js 22.22.3+, 24.15+ or 26+ (see [Install](/getting-started/install/)).

```bash
pnpm install
pnpm typecheck
pnpm test        # the server tests need TEST_DATABASE_URL pointing at a Postgres database
pnpm build       # dashboard, then CLI, then server
```

## Dashboard

The dashboard is standalone components, signals, zoneless and plain CSS, with no UI or chart library. At startup it fetches `config.json` from next to `index.html` (`{ "mode": "local" | "team", "apiBase": "…" }`) and sends every request to `${apiBase}/api/...`.

```bash
# terminal 1, from a repo with askright initialised
askright dashboard --port 4517 --no-open

# terminal 2, from packages/dashboard
pnpm start        # local mode, proxies /config.json and /api to 127.0.0.1:4517
pnpm start:team   # team mode against a team server on 127.0.0.1:8080
```

Open `http://localhost:4200/#token=<token>` with the token from the link terminal 1 printed. `packages/dashboard/README.md` has the details of team sign-in and developing against a local team server.

The API types in `packages/dashboard/src/app/api.types.ts` are a copy of `packages/askright/src/dashboard/api.ts`. Keep the two in sync.
