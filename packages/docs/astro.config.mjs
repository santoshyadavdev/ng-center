// @ts-check
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';

export default defineConfig({
  // Set to the docs site's public URL once it has one (used for the sitemap and canonical links).
  // site: 'https://ngcoach-docs.example.com',
  integrations: [
    starlight({
      title: 'ngcoach',
      description: 'An Angular-aware coach for the prompts you give AI coding agents.',
      social: [{ icon: 'github', label: 'GitHub', href: 'https://github.com/santoshyadavdev/ng-center' }],
      editLink: { baseUrl: 'https://github.com/santoshyadavdev/ng-center/edit/master/packages/docs/' },
      lastUpdated: true,
      customCss: [
        '@fontsource-variable/schibsted-grotesk',
        '@fontsource/ibm-plex-mono/400.css',
        '@fontsource/ibm-plex-mono/500.css',
        '@fontsource/kalam/400.css',
        '@fontsource/kalam/700.css',
        './src/styles/theme.css',
      ],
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
