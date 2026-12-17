import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { releaseChangelog, releaseNotes } from '../../../scripts/changelog.mjs';

const root = new URL('../../../', import.meta.url);
const read = (file: string) => JSON.parse(readFileSync(new URL(file, root), 'utf8')) as { version?: string; name?: string };

test('everything that ships has the same version (spec §12.3)', () => {
  const files = ['packages/askright/package.json', 'packages/server/package.json', 'packages/dashboard/package.json', 'plugin/.claude-plugin/plugin.json', 'package.json'];
  const versions = Object.fromEntries(files.map((f) => [f, read(f).version]));
  const expected = versions['packages/askright/package.json'];
  for (const [file, version] of Object.entries(versions)) expect({ file, version }).toEqual({ file, version: expected });
  // The reader the Release workflow uses for the GitHub release notes, so CI fails on a heading it can't read.
  expect(releaseNotes(readFileSync(new URL('CHANGELOG.md', root), 'utf8'), expected!)).not.toBe('');
});

test('the marketplace lists the plugin under the published name', () => {
  const market = read('.claude-plugin/marketplace.json') as unknown as { name: string; plugins: Array<{ name: string; source: string }> };
  expect(market.name).toBe('askright');
  expect(market.plugins).toEqual([expect.objectContaining({ name: 'askright', source: './plugin' })]);
  expect(read('plugin/.claude-plugin/plugin.json').name).toBe('askright');
});

describe('scripts/changelog.mjs', () => {
  const log = '# Changelog\n\nIntro.\n\n## Unreleased\n\n### Added\n- A thing.\n\n## 0.3.0 (2026-12-14)\n\n- Old.\n';

  test('release names the Unreleased section and keeps the rest', () => {
    const out = releaseChangelog(log, '0.3.1', '2026-12-20');
    expect(out).toBe(log.replace('## Unreleased', '## 0.3.1 (2026-12-20)'));
    expect(releaseNotes(out, '0.3.1')).toBe('### Added\n- A thing.\n');
  });

  test('release refuses a missing or empty Unreleased section, a repeated version and a bad date', () => {
    expect(() => releaseChangelog(log.replace('## Unreleased', '## Next'), '0.3.1', '2026-12-20')).toThrow(/no "## Unreleased"/);
    expect(() => releaseChangelog('## Unreleased\n\n## 0.3.0 (2026-12-14)\n', '0.3.1', '2026-12-20')).toThrow(/is empty/);
    expect(() => releaseChangelog('## Unreleased\n   \n', '0.3.1', '2026-12-20')).toThrow(/is empty/);
    expect(() => releaseChangelog(log, '0.3.0', '2026-12-20')).toThrow(/already has a section for 0.3.0/);
    expect(() => releaseChangelog(log, '0.3.1', '20.12.2026')).toThrow(/Date must/);
  });

  test('notes reads one exact version, up to the next section', () => {
    expect(releaseNotes(log, '0.3.0')).toBe('- Old.\n');
    expect(() => releaseNotes(log, '0.3')).toThrow(/no section for 0.3/);
    expect(() => releaseNotes(log.replace('0.3.0', '0x3x0'), '0.3.0')).toThrow(/no section/);
    expect(() => releaseNotes(log.replace('## 0.3.0 ', '## 0.3.0\t'), '0.3.0')).toThrow(/no section/);
    expect(() => releaseNotes('## 0.3.0 (2026-12-14)\n\n## 0.2.0\n- x\n', '0.3.0')).toThrow(/is empty/);
  });
});
