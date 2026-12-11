# ngcoach dashboard

The Angular app behind `ngcoach dashboard` (local) and the team dashboard. Standalone components,
signals, zoneless, plain CSS. No UI or chart library.

## How it finds the API

At startup the app fetches `config.json` from next to `index.html`:

```json
{ "mode": "local", "apiBase": "" }
```

Every request goes to `${apiBase}/api/...`. In local mode it carries `X-Ngcoach-Token: <token>`
(`src/app/core/api.service.ts`). `ngcoach dashboard` never serves the token: it is in the link the
command prints and opens (`http://127.0.0.1:4517/#token=...`). The app takes it from the address,
keeps it in `localStorage` for other tabs and reloads, and removes it from the address bar
(`src/app/core/config.service.ts`). The build ships **no** `config.json`: `ngcoach dashboard` (or the
team deployment) serves its own.

The API types live in `src/app/api.types.ts`, a copy of `packages/ngcoach/src/dashboard/api.ts`.
Keep the two in sync.

## Development

```bash
# terminal 1, from a repo with ngcoach initialised
ngcoach dashboard --port 4517 --no-open

# terminal 2, from packages/dashboard
pnpm start
```

`ng serve` proxies `/config.json` and `/api` to `127.0.0.1:4517` (`proxy.conf.json`), so the app uses
the running backend's config. Open `http://localhost:4200/#token=<token>`, with the token from the
link terminal 1 printed. The token changes each time `ngcoach dashboard` starts.

## Scripts

- `pnpm build`: production build to `dist/dashboard/browser`
- `pnpm test`: Vitest unit tests (`ng test --watch=false`)
- `pnpm typecheck`: app and spec TypeScript checks
