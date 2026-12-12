import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Resolve `askwell/team` to its TypeScript source, so tests run without building askwell first.
  resolve: { conditions: ['source'] },
  ssr: { resolve: { conditions: ['source'] } },
  test: { include: ['tests/**/*.test.ts'], environment: 'node' },
});
