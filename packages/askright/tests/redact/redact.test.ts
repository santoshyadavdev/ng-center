import { describe, expect, test } from 'vitest';
import type { PromptEvent } from '../../src/core/index.js';
import { DETECTORS, DETECTOR_NAMES, redact, redactEvent } from '../../src/redact/index.js';

// Fake secrets are assembled from pieces so secret scanners don't flag this file.
const AWS = 'AKIA' + 'IOSFODNN7EXAMPLE';
const GHP = 'ghp_' + 'A1b2C3d4E5f6G7h8I9j0'.repeat(2);
const GH_PAT = 'github_pat_' + '11ABCDEFG0123456789_abcdefghijklmnop';
const NPM = 'npm_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8';
const SLACK = 'xox' + 'b-1234567890-abcdefghij';
const ANTHROPIC = 'sk-' + 'ant-api03-abcdefghijklmnopqrstuvwxyz012345';
const OPENAI = 'sk-' + 'proj-abcdefghijklmnopqrstuvwxyz012345';
const GOOGLE = 'AIza' + 'SyA1234567890abcdefghijklmnopqrstuv';
const STRIPE = 'sk_' + 'live_' + '4eC39HqLyjWDarjtT1zdp7dc';
const JWT = 'eyJ' + 'hbGciOiJIUzI1NiJ9.eyJ' + 'zdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U';
const PEM = ['-----BEGIN RSA PRIVATE KEY-----', 'MIIEpAIBAAKCAQEA1234abcd', 'abcd5678efgh', '-----END RSA PRIVATE KEY-----'].join('\n');
const HIGH_ENTROPY = 'Zx8Qw3Lp9Rt2Vn7Bk4Hm6Jd1Fs5Gc0';

describe('detectors', () => {
  test.each([
    ['private-key', `key:\n${PEM}\nend`, 'key:\n[REDACTED]\nend'],
    ['aws-access-key-id', `use ${AWS} here`, 'use [REDACTED] here'],
    ['github-token', `clone with ${GHP}`, 'clone with [REDACTED]'],
    ['github-token (fine-grained)', `pat ${GH_PAT} ok`, 'pat [REDACTED] ok'],
    ['npm-token', `//registry.npmjs.org/:_authToken ${NPM}`, '//registry.npmjs.org/:_authToken [REDACTED]'],
    ['slack-token', `slack ${SLACK} bot`, 'slack [REDACTED] bot'],
    ['anthropic-key', `key ${ANTHROPIC}`, 'key [REDACTED]'],
    ['openai-key', `key ${OPENAI}`, 'key [REDACTED]'],
    ['google-api-key', `maps ${GOOGLE} x`, 'maps [REDACTED] x'],
    ['stripe-key', `charge with ${STRIPE}`, 'charge with [REDACTED]'],
    ['jwt', `jwt ${JWT} end`, 'jwt [REDACTED] end'],
    ['basic-auth', 'Authorization: Basic dXNlcjpwYXNzd29yZA==', 'Authorization: Basic [REDACTED]'],
    ['bearer-token', 'curl -H "Authorization: Bearer abc.def-123/xyz==" api', 'curl -H "Authorization: Bearer [REDACTED]" api'],
    ['url-credentials', 'connect to postgres://app:pw@db:5432/main', 'connect to postgres://app:[REDACTED]@db:5432/main'],
    ['url-credentials (empty user)', 'redis://:s3cretpassw0rd@localhost:6379', 'redis://:[REDACTED]@localhost:6379'],
    ['key-value', 'password=hunter2', 'password=[REDACTED]'],
    ['key-value (json)', '{"client_secret": "s3cr3t-value"}', '{"client_secret": "[REDACTED]"}'],
    ['key-value (yaml)', 'apiKey: abc123def', 'apiKey: [REDACTED]'],
    ['key-value (env)', 'GITHUB_TOKEN=whatever-value', 'GITHUB_TOKEN=[REDACTED]'],
    ['key-value (= value with punctuation)', 'DB_PASSWORD=p4ss;w0rd!x', 'DB_PASSWORD=[REDACTED]'],
    ['key-value (= value with comma)', 'password=abc,defghijk', 'password=[REDACTED]'],
    ['key-value (quoted, short)', '"client_secret": "abc"', '"client_secret": "[REDACTED]"'],
    ['key-value (yaml, underscore)', 'apiKey: sk_abc123def', 'apiKey: [REDACTED]'],
    ['key-value (: long plain word)', 'token: abcdefghijklmnopqr', 'token: [REDACTED]'],
    ['key-value (compound auth_token)', 'auth_token=xyz', 'auth_token=[REDACTED]'],
    ['key-value (compound authToken)', 'authToken: abc-def', 'authToken: [REDACTED]'],
    ['high-entropy', `value ${HIGH_ENTROPY} end`, 'value [REDACTED] end'],
  ])('%s', (_name, input, expected) => {
    const out = redact(input);
    expect(out.text).toBe(expected);
    expect(out.count).toBe(1);
  });

  test('every detector is listed by name, high entropy last', () => {
    expect(DETECTOR_NAMES).toEqual([
      'private-key',
      'aws-access-key-id',
      'github-token',
      'npm-token',
      'slack-token',
      'anthropic-key',
      'openai-key',
      'google-api-key',
      'stripe-key',
      'jwt',
      'bearer-token',
      'basic-auth',
      'url-credentials',
      'key-value',
      'high-entropy',
    ]);
  });
});

describe('negatives stay unchanged', () => {
  test.each([
    ['git SHA', 'revert 3f786850e387550fdab836ed7e6dc881de23001b please'],
    ['file path', 'edit src/app/features/dashboard/widgets/user-list.component.ts'],
    ['URL without credentials', 'see https://angular.dev/guide/signals?x=1#top'],
    ['URL with user but no password', 'git clone ssh://git@github.com/org/repo.git'],
    ['Angular selector', 'use <app-user-list-item2 [user]="u"> and app-root'],
    ['password alone', 'reset the password'],
    ['password with no value', 'password:'],
    ['identifier call', 'private token = inject(Token);'],
    ['identifier call with member chain', 'const password = this.form.get("password");'],
    ['TS type annotation', 'interface A { token: string; secret?: boolean }'],
    ['new expression', 'export const TOKEN = new InjectionToken<string>("t");'],
    ['comparison', 'if (token === other) {}'],
    ['arrow function', 'tokens.map(token => token.id)'],
    ['plain prose', 'Refactor the auth service so that the token refresh works'],
    ['prose after password:', 'Fix the password: reset flow is broken'],
    ['Auth: heading', 'Auth: users cannot log in'],
    ['OAuth: heading', 'OAuth: please add google login'],
    ['await expression', 'const token = await fetchToken();'],
    ['this assignment', 'this.auth = authService;'],
    ['auth type annotation', 'auth: AuthService'],
    ['this member value', 'token: this.token'],
    ['typeof value', 'const secret = typeof x;'],
    ['async value', 'token = async () => 1'],
    ['function value', 'password = function () {}'],
  ])('%s', (_name, input) => {
    expect(redact(input)).toEqual({ text: input, count: 0 });
  });
});

describe('redact', () => {
  test('several secrets in one text are all counted', () => {
    const input = `password=hunter2 and ${AWS} and postgres://u:pw@h and Bearer tok123`;
    expect(redact(input)).toEqual({
      text: 'password=[REDACTED] and [REDACTED] and postgres://u:[REDACTED]@h and Bearer [REDACTED]',
      count: 4,
    });
  });

  test('does not re-redact already redacted text', () => {
    const once = redact(`password=hunter2 ${GHP} postgres://a:b@c`);
    expect(redact(once.text)).toEqual({ text: once.text, count: 0 });
  });

  test('specific detectors win over key/value', () => {
    expect(redact(`token=${GHP}`)).toEqual({ text: 'token=[REDACTED]', count: 1 });
  });

  test('env values are replaced wherever they appear', () => {
    const out = redact('db is my-db-pass-42 and again my-db-pass-42, port 3000', {
      envValues: ['my-db-pass-42'],
    });
    expect(out).toEqual({ text: 'db is [REDACTED] and again [REDACTED], port 3000', count: 2 });
  });

  test('env values with regex characters are matched literally', () => {
    expect(redact('x a.b*c(d)e+f y', { envValues: ['a.b*c(d)e+f'] })).toEqual({ text: 'x [REDACTED] y', count: 1 });
    expect(redact('x aXb*c(d)e+f y', { envValues: ['a.b*c(d)e+f'] }).count).toBe(0);
  });

  test('env values only match at token boundaries', () => {
    const input = 'Start the development server at http://localhost:4200 and open the dashboard';
    expect(redact(input, { envValues: ['development', 'localhost', 'dashboard'] })).toEqual({
      text: 'Start the [REDACTED] server at http://[REDACTED]:4200 and open the [REDACTED]',
      count: 3,
    });
    expect(redact('set developmentMode and mydevelopment and development_x', { envValues: ['development'] })).toEqual({
      text: 'set developmentMode and mydevelopment and development_x',
      count: 0,
    });
  });

  test('empty text', () => {
    expect(redact('')).toEqual({ text: '', count: 0 });
  });
});

describe('pathological input', () => {
  const SIZE = 200_000;
  const fill = (unit: string): string => unit.repeat(Math.ceil(SIZE / unit.length)).slice(0, SIZE);
  test.each([
    ['a.'],
    ['a-'],
    ['eyJ-'],
    ['a'],
    ['1a'],
    ['password='],
    ['a://:'],
    ['Bearer '],
    ['Basic '],
    ['-----BEGIN RSA PRIVATE KEY-----\n'],
    ['password '],
  ])('every detector handles 200 KB of %j quickly', (unit) => {
    const input = fill(unit);
    const start = performance.now();
    for (const detector of DETECTORS) input.replace(detector.pattern, (m) => m);
    expect(performance.now() - start).toBeLessThan(200);
  });
});

describe('redactEvent', () => {
  const base: PromptEvent = {
    id: 'e1',
    agent: 'claude-code',
    sessionId: 's1',
    timestamp: '2026-10-03T08:00:00.000Z',
    repo: '/work/app',
    text: 'password=hunter2',
    followUps: ['ok', `use ${AWS}`],
    outcome: 'retried',
  };

  test('redacts text and followUps without mutating the input', () => {
    const out = redactEvent(base);
    expect(out).toEqual({ ...base, text: 'password=[REDACTED]', followUps: ['ok', 'use [REDACTED]'] });
    expect(base.text).toBe('password=hunter2');
    expect(base.followUps[1]).toBe(`use ${AWS}`);
  });

  test('passes env values through', () => {
    const out = redactEvent({ ...base, text: 'the key is supersecretvalue' }, { envValues: ['supersecretvalue'] });
    expect(out.text).toBe('the key is [REDACTED]');
  });
});
