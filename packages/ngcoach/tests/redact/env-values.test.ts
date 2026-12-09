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

test('reads .env and .env.* values of 8+ characters from secret-looking keys', () => {
  const repo = repoWith({
    '.env': [
      '# comment',
      'DB_PASSWORD=supersecret1',
      'PORT=3000',
      'DEBUG=true',
      'export API_KEY="quoted-secret-value"',
      "SINGLE_SECRET='single-quoted-val'",
      '',
      'not a pair',
      'SPACED_TOKEN = spaced-value-here',
      'INLINE_PASS=inline-value-x # trailing comment',
    ].join('\n'),
    '.env.local': 'LOCAL_TOKEN=local-token-value\r\nSHORT=abc\r\n',
    'other.env': 'IGNORED=ignored-value-here',
  });
  expect(envValues(repo).sort()).toEqual(
    ['inline-value-x', 'local-token-value', 'quoted-secret-value', 'single-quoted-val', 'spaced-value-here', 'supersecret1'].sort(),
  );
});

test('duplicates are returned once', () => {
  const repo = repoWith({ '.env': 'A_TOKEN=same-value-1\n', '.env.test': 'B_TOKEN=same-value-1\n' });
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

test('example, sample and template files are skipped, in any case', () => {
  const repo = repoWith({
    '.env.example': 'DB_PASSWORD=example-password-1\n',
    '.env.Sample': 'DB_PASSWORD=sample-password-1\n',
    '.ENV.TEMPLATE': 'DB_PASSWORD=template-password-1\n',
    '.env.TEMPLATE': 'DB_PASSWORD=template-password-2\n',
    '.env': 'DB_PASSWORD=real-password-1\n',
  });
  expect(envValues(repo)).toEqual(['real-password-1']);
});

test('only values of secret-looking keys or high-entropy values are kept', () => {
  const repo = repoWith({
    '.env': [
      'NODE_ENV=development',
      'HOST=localhost',
      'START_PAGE=dashboard',
      'APP_NAME=my-angular-app',
      'DATABASE_URL=postgres://localhost/main',
      'DB_PASSWORD=pw-value-1',
      'DB_PASS=pass-value-1',
      'DB_PWD=pwd-value-12',
      'SESSION_SECRET=secret-value-1',
      'GITHUB_TOKEN=token-value-1',
      'ENCRYPTION_KEY=key-value-123',
      'STRIPE_APIKEY=apikey-value-1',
      'MY_ACCESS_KEY_ID=access-value-1',
      'OAUTH_CLIENT_SECRET=client-value-1',
      'PRIVATE_KEY_PATH=private-value-1',
      'RANDOM_ID=Zx8Qw3Lp9Rt2Vn7Bk4Hm6Jd1Fs5Gc0',
    ].join('\n'),
  });
  expect(envValues(repo).sort()).toEqual(
    [
      'pw-value-1',
      'pass-value-1',
      'pwd-value-12',
      'secret-value-1',
      'token-value-1',
      'key-value-123',
      'apikey-value-1',
      'access-value-1',
      'client-value-1',
      'private-value-1',
      'Zx8Qw3Lp9Rt2Vn7Bk4Hm6Jd1Fs5Gc0',
    ].sort(),
  );
});
