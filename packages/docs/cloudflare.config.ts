// Deploys the built docs (dist/) as an assets-only Cloudflare Worker with the Cloudflare CLI (cf). No Worker code.
//   pnpm docs:deploy   (runs astro build, then cf deploy ./dist)
import { defineConfig } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'askright-docs',
    compatibilityDate: '2026-12-10',
    // Astro writes dist/404.html; Cloudflare serves it with a 404 status for unknown paths.
    assets: { notFoundHandling: '404-page' },
    // Custom domain (optional; the hostname must be in a zone on your Cloudflare account):
    // domains: ['docs.askright.example.com'],
  },
});
