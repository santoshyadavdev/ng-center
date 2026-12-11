---
title: Docs site
description: Edit, preview and deploy this documentation site with Astro and Wrangler.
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

The site deploys as a Cloudflare Worker with static assets, with the Cloudflare CLI, [Wrangler](https://developers.cloudflare.com/workers/wrangler/). The configuration is `packages/docs/wrangler.jsonc`; no Worker code is needed.

```bash
pnpm --filter @ngcoach/docs exec wrangler login   # once
pnpm docs:deploy                                  # builds, then runs wrangler deploy
```

The site is then at `https://ngcoach-docs.<your-subdomain>.workers.dev`. For a custom domain, uncomment `routes` in `wrangler.jsonc` and set `site` in `astro.config.mjs` to the same URL.
