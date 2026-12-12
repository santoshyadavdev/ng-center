// @ts-check
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';

export default defineConfig({
  // The docs site's public URL (used for the sitemap and canonical links).
  site: 'https://askright.dev',
  integrations: [
    starlight({
      title: 'askright',
      description: 'A coach for the prompts you give AI coding agents, with extra checks for Angular projects.',
      social: [{ icon: 'github', label: 'GitHub', href: 'https://github.com/santoshyadavdev/askright' }],
      editLink: { baseUrl: 'https://github.com/santoshyadavdev/askright/edit/main/packages/docs/' },
      lastUpdated: true,
      logo: { src: './src/assets/logo.svg' },
      // Starlight already sets og:title, og:description and twitter:card; these add the share image.
      head: [
        { tag: 'meta', attrs: { property: 'og:image', content: 'https://askright.dev/og.png' } },
        { tag: 'meta', attrs: { property: 'og:image:width', content: '1200' } },
        { tag: 'meta', attrs: { property: 'og:image:height', content: '630' } },
        {
          tag: 'meta',
          attrs: { property: 'og:image:alt', content: 'askright: ask your coding agent better. A coach for the prompts you give AI coding agents.' },
        },
        { tag: 'meta', attrs: { name: 'twitter:image', content: 'https://askright.dev/og.png' } },
      ],
      customCss: ['@fontsource-variable/geist', '@fontsource-variable/geist-mono', './src/styles/theme.css'],
      components: {
        Hero: './src/components/Hero.astro',
        ThemeSelect: './src/components/ThemeToggle.astro',
      },
      sidebar: [
        { label: 'Getting started', items: [{ autogenerate: { directory: 'getting-started' } }] },
        { label: 'Guides', items: [{ autogenerate: { directory: 'guides' } }] },
        { label: 'Reference', items: [{ autogenerate: { directory: 'reference' } }] },
        { label: 'Self-hosting', items: [{ autogenerate: { directory: 'self-hosting' } }] },
        { label: 'Contributing', items: [{ autogenerate: { directory: 'contributing' } }] },
      ],
    }),
  ],
});
