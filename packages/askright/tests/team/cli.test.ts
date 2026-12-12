import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { main } from '../../src/cli/main.js';
import { mainTeam } from '../../src/cli/team.js';
import { readLocalSettings } from '../../src/config/local.js';
import { repoDataDir, repoDbPath } from '../../src/config/paths.js';
import { Store } from '../../src/store/index.js';
import { readCredential, writeCredential } from '../../src/team/credentials.js';
import { dueIn, IDLE_MS, INTERVAL_MS, syncWhenDue, VERSION } from '../../src/team/sync.js';
import { tempRepo } from '../helpers/repo.js';

const SERVER = 'https://askright.acme.dev';
let repo: string;
let env: Record<string, string>;
let out: string[];
let calls: Array<{ method: string; url: string; body: unknown; headers: Record<string, string> }>;
let routes: Record<string, (body: unknown) => [number, unknown]>;

const fakeFetch = (async (input: string | URL, init: RequestInit = {}) => {
  const url = String(input);
  const method = init.method ?? 'GET';
  const raw = typeof init.body === 'string' ? init.body : '';
  let body: unknown = raw;
  try {
    body = JSON.parse(raw);
  } catch {
    // form-encoded
  }
  calls.push({ method, url, body, headers: (init.headers ?? {}) as Record<string, string> });
  const key = `${method} ${url.replace(SERVER, '').split('?')[0]}`;
  const handler = routes[key];
  if (!handler) return new Response(JSON.stringify({ error: `no route ${key}` }), { status: 404 });
  const [status, data] = handler(body);
  return new Response(JSON.stringify(data), { status });
}) as typeof fetch;

const team = (...argv: string[]) => mainTeam(argv, (s) => void out.push(s), env, repo, { fetch: fakeFetch, sleep: async () => {}, readLine: null })!;
const text = () => out.join('');

beforeEach(() => {
  repo = tempRepo({}, { git: false });
  execFileSync('git', ['init', '-q', repo]);
  execFileSync('git', ['-C', repo, 'remote', 'add', 'origin', 'git@github.com:Acme/Web.git']);
  execFileSync('git', ['-C', repo, 'config', 'user.name', 'Priya Sharma']);
  env = { ASKRIGHT_HOME: mkdtempSync(join(tmpdir(), 'ngc-team-')), ASKRIGHT_NO_BACKGROUND_SYNC: '1' };
  out = [];
  calls = [];
  routes = {
    'GET /api/v1/meta': () => [200, { version: VERSION, minCliVersion: '0.0.0', githubClientId: 'Iv1.abc', orgs: ['acme'], scopes: ['read:org', 'repo'] }],
    'POST https://github.com/login/device/code': () => [200, { device_code: 'dc', user_code: 'WXYZ-1234', verification_uri: 'https://github.com/login/device', expires_in: 900, interval: 5 }],
    'POST https://github.com/login/oauth/access_token': () => [200, { access_token: 'gho_token', token_type: 'bearer', scope: 'read:org,repo' }],
    'GET https://api.github.com/user': () => [200, { login: 'psharma' }],
    'GET /api/v1/names': () => [200, { names: ['Jan de Vries', 'jdevries'] }],
    'POST /api/v1/sync': (b) => [200, { storedPrompts: (b as { prompts: unknown[] }).prompts.length, deletedPrompts: (b as { deletedPromptIds: unknown[] }).deletedPromptIds.length }],
  };
});

function initTeam() {
  expect(main(['init', '--team', `${SERVER}/`], (s) => void out.push(s), env, repo)).toBe(0);
}

function seed() {
  const store = new Store(repoDbPath(repo));
  store.setImportSince(null);
  store.saveEvent({ id: 'e1', agent: 'claude-code', sessionId: 's', timestamp: '2026-12-10T10:00:00.000Z', repo, text: 'ask Jan de Vries and Priya about the cart', followUps: [], outcome: 'accepted' }, []);
  store.close();
}

test('init --team writes team.json and the plugin settings, and explains what to commit', () => {
  initTeam();
  expect(JSON.parse(readFileSync(join(repo, '.askright/team.json'), 'utf8'))).toEqual({ server: SERVER });
  expect(JSON.parse(readFileSync(join(repo, '.claude/settings.json'), 'utf8')).enabledPlugins).toEqual({ 'askright@askright': true });
  expect(text()).toContain('Commit .askright/team.json and .claude/settings.json');
  expect(text()).toContain('askright login');
  expect(main(['init', '--team', 'http://example.com'], (s) => void out.push(s), env, repo)).toBe(2);
});

test('init --team warns when .gitignore would keep team.json out of git', () => {
  writeFileSync(join(repo, '.gitignore'), '.askright/\n');
  initTeam();
  expect(text()).toContain('Warning: .gitignore ignores .askright/team.json');
  out = [];
  writeFileSync(join(repo, '.gitignore'), '.askright/data/\n');
  initTeam();
  expect(text()).not.toContain('ignores .askright/team.json');
});

test('login refuses a server that asks GitHub for more access than askright needs', async () => {
  initTeam();
  routes['GET /api/v1/meta'] = () => [200, { version: VERSION, minCliVersion: '0.0.0', githubClientId: 'Iv1.abc', orgs: ['acme'], scopes: ['read:org', 'repo', 'delete_repo'] }];
  out = [];
  expect(await team('login')).toBe(1);
  expect(text()).toContain('asks for GitHub access askright never needs (delete_repo)');
  expect(calls.some((c) => c.url.includes('/login/device/code'))).toBe(false);
});

test('login can pin the team server’s GitHub OAuth app', async () => {
  initTeam();
  out = [];
  env.ASKRIGHT_GITHUB_CLIENT_ID = 'Iv1.other';
  expect(await team('login')).toBe(1);
  expect(text()).toContain('uses GitHub OAuth app Iv1.abc, not Iv1.other');
  expect(calls.some((c) => c.url.includes('/login/device/code'))).toBe(false);
  env.ASKRIGHT_GITHUB_CLIENT_ID = 'Iv1.abc';
  expect(await team('login')).toBe(0);
});

test('sync refuses while another process is sending, and a refresh never brings back a signed-out account', async () => {
  initTeam();
  seed();
  writeCredential(env, SERVER, { login: 'psharma', accessToken: 'gho_token' });
  mkdirSync(repoDataDir(repo), { recursive: true });
  writeFileSync(join(repoDataDir(repo), 'send.lock'), String(process.ppid));
  expect(await team('sync')).toBe(1);
  expect(text()).toContain('Another askright sync is sending');
  expect(calls.some((c) => c.url.endsWith('/api/v1/sync'))).toBe(false);
  writeFileSync(join(repoDataDir(repo), 'send.lock'), '999999999');
  out = [];
  // `askright logout` while the refresh is in flight.
  writeCredential(env, SERVER, { login: 'psharma', accessToken: 'old', refreshToken: 'ghr_1', expiresAt: '2000-01-01T00:00:00.000Z' });
  routes['POST /api/v1/auth/refresh'] = () => (writeCredential(env, SERVER, null), [200, { accessToken: 'new', refreshToken: 'ghr_2' }]);
  expect(await team('sync')).toBe(1);
  expect(text()).toContain('Not signed in');
  expect(readCredential(env, SERVER)).toBeNull();
});

test('login runs the device flow and stores the token privately', async () => {
  initTeam();
  out = [];
  expect(await team('login')).toBe(0);
  expect(text()).toContain('enter the code WXYZ-1234');
  expect(text()).toContain('Signed in to https://askright.acme.dev as psharma.');
  expect(readCredential(env, SERVER)).toEqual({ login: 'psharma', accessToken: 'gho_token' });
  expect(statSync(join(env.ASKRIGHT_HOME!, 'credentials.json')).mode & 0o777).toBe(0o600);
  const device = calls.find((c) => c.url.endsWith('/login/device/code'))!;
  expect(device.body).toBe('client_id=Iv1.abc&scope=read%3Aorg+repo');
  out = [];
  expect(await team('logout')).toBe(0);
  expect(readCredential(env, SERVER)).toBeNull();
});

test('sync: needs sign-in; private sends summaries only; share sends prompts with names removed', async () => {
  initTeam();
  seed();
  out = [];
  expect(await team('sync')).toBe(1);
  expect(text()).toContain('Run `askright login`');

  writeCredential(env, SERVER, { login: 'psharma', accessToken: 'gho_token' });
  out = [];
  expect(await team('sync')).toBe(0);
  expect(text()).toContain('Synced acme/web to https://askright.acme.dev (private mode): 1 day of summaries, no prompt text.');
  let sync = calls.filter((c) => c.url.endsWith('/api/v1/sync')).at(-1)!;
  expect(sync.headers.authorization).toBe('Bearer gho_token');
  expect(sync.headers['x-askright-version']).toBe(VERSION);
  expect(sync.body).toMatchObject({ repo: 'acme/web', mode: 'private', prompts: [], days: [{ day: '2026-12-10', prompts: 1 }] });
  const devId = readLocalSettings(repo).developerId!;
  expect((sync.body as { developerId: string }).developerId).toBe(devId);

  main(['privacy', 'share'], () => {}, env, repo);
  expect(await team('sync')).toBe(0);
  sync = calls.filter((c) => c.url.endsWith('/api/v1/sync')).at(-1)!;
  expect((sync.body as { prompts: Array<{ text: string }> }).prompts[0]!.text).toBe('ask [NAME] and [NAME] about the cart');
  expect((sync.body as { developerId: string }).developerId).toBe(devId);
});

test('server errors: an old CLI is told which version to install; a 401 says to log in again', async () => {
  initTeam();
  writeCredential(env, SERVER, { login: 'psharma', accessToken: 'gho_token' });
  routes['POST /api/v1/sync'] = () => [426, { error: 'old', minCliVersion: '9.0.0' }];
  out = [];
  expect(await team('sync')).toBe(1);
  expect(text()).toContain('needs askright 9.0.0 or later');
  routes['GET /api/v1/names'] = () => [401, { error: 'Bad token.' }];
  out = [];
  expect(await team('sync')).toBe(1);
  expect(text()).toContain('Bad token. Run `askright login` again.');
});

test('expiring tokens are refreshed through the server', async () => {
  initTeam();
  seed();
  writeCredential(env, SERVER, { login: 'psharma', accessToken: 'old', refreshToken: 'ghr_1', expiresAt: '2000-01-01T00:00:00.000Z' });
  routes['POST /api/v1/auth/refresh'] = () => [200, { accessToken: 'new', refreshToken: 'ghr_2', expiresAt: '2099-01-01T00:00:00.000Z' }];
  expect(await team('sync')).toBe(0);
  expect(calls.filter((c) => c.url.endsWith('/api/v1/sync')).at(-1)!.headers.authorization).toBe('Bearer new');
  expect(readCredential(env, SERVER)).toMatchObject({ accessToken: 'new', refreshToken: 'ghr_2' });
});

test('when due: 15 minutes idle or 30 minutes since the last send; nothing to send means exit', () => {
  const store = new Store(':memory:');
  const t0 = Date.parse('2026-12-10T10:00:00.000Z');
  expect(dueIn(store, t0, t0)).toBeNull();
  store.saveEvent({ id: 'x', agent: 'claude-code', sessionId: 's', timestamp: new Date(t0).toISOString(), repo: '/r', text: 't', followUps: [], outcome: 'accepted' }, []);
  expect(dueIn(store, t0 + 60_000, t0)).toBe(IDLE_MS - 60_000);
  expect(dueIn(store, t0 + IDLE_MS, t0)).toBe(0);
  store.setMeta('last_sync_at', new Date(t0 - INTERVAL_MS + 120_000).toISOString());
  expect(dueIn(store, t0 + 60_000, t0)).toBe(60_000);
  // Sent: nothing is due until something changes, whatever the prompt timestamps say.
  store.setMeta('synced_rev', String(store.changeRevision()));
  expect(dueIn(store, t0 + 60_000, t0)).toBeNull();
  // A prompt that finishes later keeps its earlier timestamp, but is a change.
  store.saveEvent({ id: 'x', agent: 'claude-code', sessionId: 's', timestamp: new Date(t0).toISOString(), repo: '/r', text: 't', followUps: ['more'], outcome: 'accepted' }, []);
  expect(dueIn(store, t0 + 60_000, t0)).not.toBeNull();
  store.setMeta('synced_rev', String(store.changeRevision()));
  store.markChanged();
  expect(dueIn(store, t0 + 60_000, t0)).not.toBeNull();
  store.close();
});

test('sync --when-due waits, sends once, and only one runs at a time', async () => {
  initTeam();
  seed();
  writeCredential(env, SERVER, { login: 'psharma', accessToken: 'gho_token' });
  let clock = Date.parse('2026-12-10T10:01:00.000Z');
  const waits: number[] = [];
  const r = await syncWhenDue(repo, env, { fetch: fakeFetch, now: () => clock, sleep: async (ms) => void (waits.push(ms), (clock += ms)) });
  expect(r).toBe('sent');
  expect(waits).toEqual([14 * 60_000]);
  expect(await syncWhenDue(repo, env, { fetch: fakeFetch, now: () => clock })).toBe('nothing');
  writeFileSync(join(repo, '.askright/data/sync.lock'), String(process.ppid));
  expect(await syncWhenDue(repo, env, { fetch: fakeFetch, now: () => clock })).toBe('busy');
  writeFileSync(join(repo, '.askright/data/sync.lock'), '999999');
  expect(await syncWhenDue(repo, env, { fetch: fakeFetch, now: () => clock })).toBe('nothing');
  expect(existsSync(join(repo, '.askright/data/sync.lock'))).toBe(false);
});

test('suggest --team lists and approves through the server', async () => {
  initTeam();
  writeCredential(env, SERVER, { login: 'psharma', accessToken: 'gho_token' });
  routes['GET /api/suggestions'] = () => [200, { items: [{ id: 3, line: 'Use signals.', reason: '2 developers', source: 'review', ruleId: null, status: 'pending', createdAt: 't', decidedAt: null }] }];
  routes['POST /api/suggestions/3/approve'] = () => [200, { status: 'pr-opened', url: 'https://github.com/acme/web/pull/9' }];
  out = [];
  expect(await team('suggest', '--team')).toBe(0);
  expect(text()).toContain('#3  Use signals.');
  out = [];
  expect(await team('suggest', '--team', 'approve', '3')).toBe(0);
  expect(text()).toBe('Opened a pull request for #3: https://github.com/acme/web/pull/9\n');
  expect(calls.at(-1)!.url).toBe(`${SERVER}/api/suggestions/3/approve?repo=acme%2Fweb`);
  expect(mainTeam(['suggest'], () => {}, env, repo)).toBeNull();
});

test('the first-capture notice says whether team mode is on', async () => {
  const { noticeText } = await import('../../src/hook/index.js');
  main(['init'], () => {}, env, repo);
  expect(noticeText(repo)).toContain('Team mode is off: nothing leaves your machine.');
  initTeam();
  expect(noticeText(repo)).toContain(`Team mode is on (${SERVER}). You are in private mode`);
});
