import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { envValues } from '../../src/redact/index.js';

function repoWith(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'ngc-env-'));
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(dir, name), content);
  }
  return dir;
}

test('reads .env and .env.* values of 8+ characters', () => {
  const repo = repoWith({
    '.env': [
      '# comment',
      'DB_PASSWORD=supersecret1',
      'PORT=3000',
      'DEBUG=true',
      'export API_KEY="quoted-secret-value"',
      "SINGLE='single-quoted-val'",
      '',
      'not a pair',
      'SPACED = spaced-value-here',
      'INLINE=inline-value-x # trailing comment',
    ].join('\n'),
    '.env.local': 'LOCAL_TOKEN=local-token-value\r\nSHORT=abc\r\n',
    'other.env': 'IGNORED=ignored-value-here',
  });
  expect(envValues(repo).sort()).toEqual(
    ['inline-value-x', 'local-token-value', 'quoted-secret-value', 'single-quoted-val', 'spaced-value-here', 'supersecret1'].sort(),
  );
});

test('duplicates are returned once', () => {
  const repo = repoWith({ '.env': 'A=same-value-1\n', '.env.test': 'B=same-value-1\n' });
  expect(envValues(repo)).toEqual(['same-value-1']);
});

test('a repo without .env files gives no values', () => {
  expect(envValues(repoWith({}))).toEqual([]);
});

test('a missing repo folder gives no values', () => {
  expect(envValues(join(tmpdir(), 'ngc-does-not-exist-xyz'))).toEqual([]);
});

test('directories named like .env are skipped', () => {
  const repo = repoWith({});
  mkdirSync(join(repo, '.env.d'));
  expect(envValues(repo)).toEqual([]);
});
