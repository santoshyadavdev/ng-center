---
title: Docs site
description: Edit, preview and deploy this documentation site with Astro and the Cloudflare CLI (cf).
sidebar:
  order: 2
---

This site is an [Astro Starlight](https://starlight.astro.build) project in `packages/docs`. Pages are Markdown files in `packages/docs/src/content/docs/`; the folder a page is in decides its sidebar group, and `sidebar.order` in its frontmatter its position.

```bash
pnpm docs:dev       # http://localhost:4321, reloads on save
pnpm docs:build     # static site in packages/docs/dist (CI runs this; pnpm build does not)
```

Link to other pages with site paths such as `/guides/team-mode/`, not file names.

## Deploy to Cloudflare

The site deploys as an assets-only Cloudflare Worker with the Cloudflare CLI, [`cf`](https://developers.cloudflare.com/cf/).
The configuration is `packages/docs/cloudflare.config.ts`; no Worker code is needed.

```bash
pnpm --filter @askright/docs exec cf auth login   # once; in CI set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID instead
pnpm docs:deploy                                 # builds, then runs cf deploy ./dist
```

To check a deploy without uploading or signing in, run `pnpm --filter @askright/docs exec cf deploy ./dist --dry-run`
after `pnpm docs:build`.

The site is then at `https://askright.dev` (and `https://askright-docs.<your-subdomain>.workers.dev`). The domain is
set in `domains` in `cloudflare.config.ts`, and `site` in `astro.config.mjs` holds the same URL; change both together.
A fork that deploys to its own Cloudflare account must remove or change `domains`, because the hostname has to be in a
zone on that account.
