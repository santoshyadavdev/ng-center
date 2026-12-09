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

## Scripts

- `pnpm build`: production build to `dist/dashboard/browser`
- `pnpm test`: Vitest unit tests (`ng test --watch=false`)
- `pnpm typecheck`: app and spec TypeScript checks
