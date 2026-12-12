# askright dashboard

The Angular app behind `askright dashboard` (local) and the team dashboard. Standalone components,
signals, zoneless, plain CSS. No UI or chart library.

## How it finds the API

At startup the app fetches `config.json` from next to `index.html`:

```json
{ "mode": "local", "apiBase": "" }
```

Every request goes to `${apiBase}/api/...`. In local mode it carries `X-Askright-Token: <token>`
(`src/app/core/api.service.ts`). `askright dashboard` never serves the token: it is in the link the
command prints and opens (`http://127.0.0.1:4517/#token=...`). The app takes it from the address,
keeps it in `localStorage` for other tabs and reloads, and removes it from the address bar
(`src/app/core/config.service.ts`). The build ships **no** `config.json`: `askright dashboard` (or the
team deployment) serves its own.

The API types live in `src/app/api.types.ts`, a copy of `packages/askright/src/dashboard/api.ts`.
Keep the two in sync.

## Development

```bash
# terminal 1, from a repo with askright initialised
askright dashboard --port 4517 --no-open

# terminal 2, from packages/dashboard
pnpm start
```

`ng serve` proxies `/config.json` and `/api` to `127.0.0.1:4517` (`proxy.conf.json`), so the app uses
the running backend's config. Open `http://localhost:4200/#token=<token>`, with the token from the
link terminal 1 printed. The token changes each time `askright dashboard` starts.

## Team mode

With `"mode": "team"` the same build becomes the team dashboard. `apiBase` is the team server's URL
and `config.json` has **no** token:

```json
{ "mode": "team", "apiBase": "https://askright.example.com" }
```

What changes (contract: `packages/askright/src/team/protocol.ts`):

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
- **Read-only prompts.** No delete buttons: developers delete locally with `askright delete` and the
  deletion syncs. History and Search only show prompts from developers in sharing mode.
- **Suggestions.** Approving opens a pull request under the signed-in user's GitHub account and links to it.
- **Overview** has no "Latest review" card (the team server has no `/api/review`).

### Developing against a local team server

```bash
# terminal 1: the team server on 127.0.0.1:8080 (packages/server), with
#   ASKRIGHT_ALLOWED_ORIGINS=http://localhost:4200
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

1. `pnpm build`, then serve `dist/dashboard/browser` from any static host, over HTTPS.
2. Put a `config.json` next to `index.html`:
   ```json
   { "mode": "team", "apiBase": "https://askright.example.com" }
   ```
3. Route unknown paths to `index.html` (SPA fallback), at least `/auth/callback`.
4. On the team server, add the dashboard's origin to `ASKRIGHT_ALLOWED_ORIGINS`, and set the GitHub
   OAuth app's callback URL to `https://<dashboard host>/auth/callback`. If the app is served under a
   path, the callback is `<base href>auth/callback`.

Team deployments need HTTPS: the dashboard sends the GitHub sign-in session with every API call. It refuses to
start in team mode when `apiBase` (or, with an empty `apiBase`, the page itself) is plain `http://`, except on
`127.0.0.1` or `localhost` for development.

## Scripts

- `pnpm start`: dev server, local mode (config and API proxied to `askright dashboard` on port 4517)
- `pnpm start:team`: dev server, team mode (`dev/config.team.json`)
- `pnpm build`: production build to `dist/dashboard/browser`
- `pnpm test`: Vitest unit tests (`ng test --watch=false`)
- `pnpm typecheck`: app and spec TypeScript checks
