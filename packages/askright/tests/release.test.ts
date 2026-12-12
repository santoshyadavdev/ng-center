import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const root = new URL('../../../', import.meta.url);
const read = (file: string) => JSON.parse(readFileSync(new URL(file, root), 'utf8')) as { version?: string; name?: string };

test('everything that ships has the same version (spec §12.3)', () => {
  const files = ['packages/askright/package.json', 'packages/server/package.json', 'packages/dashboard/package.json', 'plugin/.claude-plugin/plugin.json', 'package.json'];
  const versions = Object.fromEntries(files.map((f) => [f, read(f).version]));
  const expected = versions['packages/askright/package.json'];
  for (const [file, version] of Object.entries(versions)) expect({ file, version }).toEqual({ file, version: expected });
  expect(readFileSync(new URL('CHANGELOG.md', root), 'utf8')).toContain(`## ${expected}`);
});

test('the marketplace lists the plugin under the published name', () => {
  const market = read('.claude-plugin/marketplace.json') as unknown as { name: string; plugins: Array<{ name: string; source: string }> };
  expect(market.name).toBe('askright');
  expect(market.plugins).toEqual([expect.objectContaining({ name: 'askright', source: './plugin' })]);
  expect(read('plugin/.claude-plugin/plugin.json').name).toBe('askright');
});
