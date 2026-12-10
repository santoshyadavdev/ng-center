# ngcoach dashboard

The Angular app behind `ngcoach dashboard` (local) and the team dashboard. Standalone components,
signals, zoneless, plain CSS. No UI or chart library.

## How it finds the API

At startup the app fetches `config.json` from next to `index.html`:

```json
{ "mode": "local", "apiBase": "http://127.0.0.1:4517", "token": "dev" }
```

Every request goes to `${apiBase}/api/...`, with `X-Ngcoach-Token: <token>` when a token is set
(`src/app/core/api.service.ts`). The production build ships **no** `config.json`: `ngcoach dashboard`
(or the team deployment) serves its own.

The API types live in `src/app/api.types.ts`, a copy of `packages/ngcoach/src/dashboard/api.ts`.
Keep the two in sync.

## Development

```bash
# terminal 1, from a repo with ngcoach initialised
ngcoach dashboard --port 4517

# terminal 2, from packages/dashboard
pnpm start   # http://localhost:4200
```

`pnpm start` uses the development build, which adds `dev/config.json` (only that configuration
copies it; `public/` has no `config.json`). It points at `http://127.0.0.1:4517` with token `dev`.

If the ngcoach server does not answer cross-origin requests from `localhost:4200`, set `apiBase` to
`""` in `dev/config.json`: `ng serve` proxies `/api` to `127.0.0.1:4517` (`proxy.conf.json`).

## Team mode

With `"mode": "team"` the same build becomes the team dashboard. `apiBase` is the team server's URL
and `config.json` has **no** token:

```json
{ "mode": "team", "apiBase": "https://ngcoach.example.com" }
```

What changes (contract: `packages/ngcoach/src/team/protocol.ts`):

- **Sign-in with GitHub (web flow).** Without a session the app shows a sign-in page. It reads
  `githubClientId` and `scopes` from `GET ${apiBase}/api/v1/meta`, stores a random `state` in
  `sessionStorage` and sends the browser to `https://github.com/login/oauth/authorize` with
  `redirect_uri=<origin>/auth/callback`. The `/auth/callback` route checks `state`, posts
  `{ code, redirectUri }` to `${apiBase}/api/v1/auth/exchange` and keeps the returned session in
  `sessionStorage` (never `localStorage`). Every team call sends `Authorization: Bearer <session token>`.
  A 401 or a passed `expiresAt` drops the session and shows sign-in again. "Sign out" calls
  `DELETE ${apiBase}/api/v1/auth/session` (`src/app/core/team.service.ts`).
- **Repo picker.** The sidebar lists `GET /api/v1/repos`; the choice is kept in `localStorage`
  (first repo by default) and every `/api/...` call gets `?repo=owner/name`.
- **Read-only prompts.** No delete buttons: developers delete locally with `ngcoach delete` and the
  deletion syncs. History and Search only show prompts from developers in sharing mode.
- **Suggestions.** Approving opens a pull request under the signed-in user's GitHub account and links to it.
- **Overview** has no "Latest review" card (the team server has no `/api/review`).

### Developing against a local team server

```bash
# terminal 1: the team server on 127.0.0.1:8080 (packages/server), with
#   NGCOACH_ALLOWED_ORIGINS=http://localhost:4200
# and a GitHub OAuth app whose callback URL is http://localhost:4200/auth/callback

# terminal 2, from packages/dashboard
pnpm start:team   # http://localhost:4200
```

`pnpm start:team` runs `ng serve --configuration team`: the development build plus the `team`
configuration, which copies `dev/config.team.json` (`{"mode":"team","apiBase":"http://127.0.0.1:8080"}`)
and swaps `src/app/core/config-url.ts` for `config-url.team.ts` so the app reads that file instead of
`config.json`. Open the app at `http://localhost:4200` (not `127.0.0.1`), so the redirect URI matches
the OAuth app and the allowed origin.

### Deploying the team dashboard

1. `pnpm build`, then serve `dist/dashboard/browser` from any static host.
2. Put a `config.json` next to `index.html`:
   ```json
   { "mode": "team", "apiBase": "https://ngcoach.example.com" }
   ```
3. Route unknown paths to `index.html` (SPA fallback), at least `/auth/callback`.
4. On the team server, add the dashboard's origin to `NGCOACH_ALLOWED_ORIGINS`, and set the GitHub
   OAuth app's callback URL to `https://<dashboard host>/auth/callback`. If the app is served under a
   path, the callback is `<base href>auth/callback`.

## Scripts

- `pnpm start`: dev server, local mode (`dev/config.json`)
- `pnpm start:team`: dev server, team mode (`dev/config.team.json`)
- `pnpm build`: production build to `dist/dashboard/browser`
- `pnpm test`: Vitest unit tests (`ng test --watch=false`)
- `pnpm typecheck`: app and spec TypeScript checks
