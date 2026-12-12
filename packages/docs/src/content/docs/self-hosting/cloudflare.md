---
title: Team dashboard on Cloudflare
description: Host the static team dashboard on Cloudflare Workers with the Cloudflare CLI (cf).
sidebar:
  order: 3
---

The team dashboard is a static Angular build that reads the server address from `config.json` at startup, so it can
be hosted on Cloudflare (or any static host). The **team server can't**: it needs Node and Postgres, so run it
as described in [Docker and Postgres](/self-hosting/docker/).

These steps use Workers with static assets, which Cloudflare recommends for new static sites. No Worker code is
needed. (Checked against Cloudflare's docs on 2026-12-11, with `cf` 1.1.)

## 1. Build

```bash
pnpm install && pnpm --filter ./packages/dashboard build
mkdir -p askright-dashboard && cp -R packages/dashboard/dist/dashboard/browser/. askright-dashboard/public/
```

## 2. Add `config.json`

```bash
echo '{"mode":"team","apiBase":"https://askright-api.example.com"}' > askright-dashboard/public/config.json
```

`apiBase` is the team server's public HTTPS URL. The app checks `config.json` again on every load, so changing
it only needs a redeploy, not a rebuild.

## 3. Configure and deploy

The deploy uses the Cloudflare CLI, [`cf`](https://developers.cloudflare.com/cf/). Its configuration file is TypeScript,
so install `cf` next to it:

`askright-dashboard/package.json`:

```json
{ "private": true, "type": "module", "devDependencies": { "cf": "^1.1.0" } }
```

`askright-dashboard/cloudflare.config.ts`:

```ts
import { defineConfig } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'askright-dashboard',
    compatibilityDate: '2026-12-10',
    // Unknown paths (/history, /auth/callback, ...) get index.html; real files such as config.json are served as is.
    assets: { notFoundHandling: 'single-page-application' },
  },
});
```

```bash
cd askright-dashboard && npm install
npx cf auth login           # once; in CI set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID instead
npx cf deploy ./public
```

`cf` keeps its own sign-in and does not reuse a Wrangler login. The dashboard is then at
`https://askright-dashboard.<your-subdomain>.workers.dev`. `npx cf deploy ./public --dry-run` checks everything
without uploading or signing in.

## 4. Custom domain (optional)

The hostname must be in a zone on your Cloudflare account, with no existing DNS record for it. Add it to the
`worker` section of `cloudflare.config.ts` and deploy again; Cloudflare creates the DNS record and the certificate:

```ts
    domains: ['askright.example.com'],
```

Or use the Cloudflare dashboard: **Workers & Pages → askright-dashboard → Settings → Domains & Routes → Add → Custom Domain**.

## 5. Tell the server and GitHub about the dashboard

1. Add the dashboard's origin to the server's `ASKRIGHT_ALLOWED_ORIGINS`, for example
   `https://askright.example.com` or the `workers.dev` address. Restart the server.
2. Add `<dashboard URL>/auth/callback` to the GitHub OAuth app's authorization callback URLs.

Then open the dashboard and sign in with GitHub.

## Notes

- The dashboard holds no data and no secrets. Everything it shows comes from the server after sign-in, so a
  public static host is fine.
- On the free plan, static asset requests are free and unlimited. The limits are 20,000 files and 25 MiB per
  file; the dashboard is far below both.
