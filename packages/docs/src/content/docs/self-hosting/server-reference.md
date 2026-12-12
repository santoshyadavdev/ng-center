---
title: Team server reference
description: Environment variables, GitHub OAuth app and API routes of the askright team server.
sidebar:
  order: 4
---

The HTTP service behind askright team mode: it receives developers' summaries and shared prompts from `askright sync`, and serves the team dashboard's JSON API. It needs Postgres and runs migrations itself on start.

The wire contract lives in `packages/askright/src/team/protocol.ts`.

## Environment variables

| Variable | Required | Default | Meaning |
|---|---|---|---|
| `DATABASE_URL` | yes | | Postgres connection string |
| `GITHUB_CLIENT_ID` | yes | | GitHub OAuth app client id |
| `GITHUB_CLIENT_SECRET` | yes | | GitHub OAuth app client secret (web sign-in and token refresh) |
| `ASKRIGHT_GITHUB_ORGS` | yes | | Comma-separated GitHub organizations this server serves (case-insensitive). Only their active members get in, and only for repos owned by them. |
| `ASKRIGHT_SECRET` | yes | | 32+ random characters. Encrypts the GitHub tokens of dashboard sessions (AES-256-GCM). Changing it signs everyone out of the dashboard. |
| `ASKRIGHT_ALLOWED_ORIGINS` | no | none | Comma-separated exact origins of team dashboards, e.g. `https://askright.example.com`. Used for CORS and to check the dashboard's sign-in `redirectUri`. Browser requests from other origins are refused. |
| `ASKRIGHT_PUBLIC_URL` | no | | The server's public URL |
| `ASKRIGHT_STORE_UPLOADER` | no | `true` | `false` stores no GitHub login with uploads; only the developer's random id |
| `ASKRIGHT_MIN_CLI_VERSION` | no | `<major>.<minor>.0` of the server | Older CLIs get `426` on sync |
| `PORT` | no | `8080` | |
| `HOST` | no | `127.0.0.1` | Address to listen on. The server speaks plain HTTP and receives GitHub tokens, so put a TLS-terminating proxy in front of it. Set `0.0.0.0` only when that proxy can't reach `127.0.0.1` (for example from another container), and keep the port closed to everything else. |

The server checks all of them at start and lists every problem at once.

## GitHub OAuth app

Create one OAuth app for the team (GitHub → Settings → Developer settings → OAuth Apps, or the organization's settings):

- **Enable Device Flow**: on. `askright login` uses the device flow from the terminal and talks to GitHub directly.
- **Authorization callback URL**: each team dashboard's `/auth/callback` URL, for example `https://askright.example.com/auth/callback`. Add every dashboard origin to `ASKRIGHT_ALLOWED_ORIGINS` too. Use no `#fragment`.
- **Scopes** requested by the clients: `read:org repo` (membership checks, repo access checks, and opening `AGENTS.md` pull requests as the approving developer).
- Give the client id and secret to the server as `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`.

Expiring user tokens (8 hours plus a refresh token) are supported: the CLI refreshes through `POST /api/v1/auth/refresh`, which holds the client secret, and dashboard sessions end when the GitHub token does.

## Routes

| Route | Auth | |
|---|---|---|
| `GET /healthz` | none | Checks the database |
| `GET /api/v1/meta` | none | `ServerMeta` |
| `POST /api/v1/auth/exchange` | none | Dashboard web flow: `{code, redirectUri}` → `AuthSession` (`ngs_…`, 8 h or the GitHub token's expiry) |
| `POST /api/v1/auth/refresh` | none | `{refreshToken}` → `GitHubTokens` |
| `DELETE /api/v1/auth/session` | session | Sign out |
| `POST /api/v1/sync` | yes | Needs `X-Askright-Version` ≥ the minimum, else `426` |
| `GET /api/v1/names?repo=` | yes | Org member logins and display names, for name removal |
| `GET /api/v1/repos` | yes | `TeamRepos` the caller can access |
| `GET /api/overview`, `/api/prompts`, `/api/scores`, `/api/mistakes`, `/api/digest`, `/api/suggestions` `?repo=` | yes | The local dashboard's shapes, for the whole team |
| `GET /api/repos` | yes | Local `Repos` shape |
| `POST /api/suggestions/:id/approve?repo=` | yes | Opens a PR adding the line to `AGENTS.md` as the caller |
| `POST /api/suggestions/:id/reject?repo=` | yes | |

Auth is `Authorization: Bearer <GitHub token or ngs_ session>`. Every request with a repo also needs `permissions.pull` on it. `DELETE` on dashboard routes is `405`: developers delete locally with `askright delete` and the deletion syncs. No route returns a developer id or an uploader login.

## Run

From the repo root, build askright first (the server imports `askright/team` from its `dist/`):

```sh
pnpm install
pnpm --filter askright build
cd packages/server
pnpm build
DATABASE_URL=postgres://… GITHUB_CLIENT_ID=… GITHUB_CLIENT_SECRET=… \
ASKRIGHT_GITHUB_ORGS=acme ASKRIGHT_SECRET="$(openssl rand -base64 48)" \
ASKRIGHT_ALLOWED_ORIGINS=https://askright.example.com pnpm start
```

Development:

```sh
pnpm typecheck
pnpm test        # Vitest with PGlite (in-memory Postgres) and a fake GitHub; no database needed
```

The server stops cleanly on `SIGTERM`. For Docker images, see [Docker and Postgres](/self-hosting/docker/).
