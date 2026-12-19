/**
 * End to end: the real askright CLI sync code talking HTTP to the real server app (PGlite, fake GitHub).
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { main } from '../../askright/src/cli/main.js';
import { repoDbPath } from '../../askright/src/config/paths.js';
import { Store } from '../../askright/src/store/index.js';
import { writeCredential } from '../../askright/src/team/credentials.js';
import { syncRepo } from '../../askright/src/team/sync.js';
import { createApp } from '../src/app.js';
import { FakeGitHub } from './helpers/fake-github.js';
import { testConfig } from './helpers/harness.js';
import { testDb } from './helpers/pglite.js';

let base: string;
let close: () => Promise<void>;
const github = new FakeGitHub();

beforeAll(async () => {
  const db = await testDb();
  github.addUser('tok-priya', { login: 'psharma', orgs: ['acme'], repos: { 'acme/web': true } });
  github.addUser('tok-jan', { login: 'jdevries', orgs: ['acme'], repos: { 'acme/web': true } });
  github.addUser('tok-out', { login: 'outsider', orgs: [], repos: {} });
  github.members.set('acme', ['psharma', 'Priya Sharma', 'jdevries', 'Jan de Vries']);
  const { server } = createApp({ config: testConfig(), db, github, version: '0.2.0' });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = () => new Promise<void>((r) => server.close(() => r()));
});
afterAll(() => close());

function developer(token: string, gitName: string) {
  const repo = realpathSync(mkdtempSync(join(tmpdir(), 'ngc-e2e-')));
  execFileSync('git', ['init', '-q', repo]);
  execFileSync('git', ['-C', repo, 'remote', 'add', 'origin', 'https://github.com/acme/web.git']);
  execFileSync('git', ['-C', repo, 'config', 'user.name', gitName]);
  const env = { ASKRIGHT_HOME: mkdtempSync(join(tmpdir(), 'ngc-e2e-home-')), ASKRIGHT_NO_BACKGROUND_SYNC: '1' };
  expect(main(['init', '--team', base], () => {}, env, repo)).toBe(0);
  writeCredential(env, base, { login: gitName, accessToken: token });
  return { repo, env };
}

function capture(repo: string, id: string, text: string, followUps: string[] = []) {
  const store = new Store(repoDbPath(repo));
  store.saveEvent(
    { id, agent: 'claude-code', sessionId: 's', timestamp: '2026-12-10T10:00:00.000Z', repo, text, followUps, outcome: 'accepted' },
    [{ ruleId: 'gen/test-runner', severity: 'warn', message: 'm', evidence: 'jest' }],
  );
  store.close();
}

const api = async (path: string, token: string, method = 'GET') => {
  const res = await fetch(`${base}${path}`, { method, headers: { authorization: `Bearer ${token}` } });
  return { status: res.status, body: await res.json().catch(() => null) };
};

test('two developers sync; the team sees summaries, shared text without names, and a team suggestion that becomes a PR', async () => {
  const priya = developer('tok-priya', 'Priya Sharma');
  const jan = developer('tok-jan', 'Jan de Vries');

  capture(priya.repo, 'p1aaaaaaaaaaaaaa', 'Jan de Vries wants jest here, ask psharma');
  main(['privacy', 'share'], () => {}, priya.env, priya.repo);
  capture(jan.repo, 'j1bbbbbbbbbbbbbb', 'add *ngFor to the list');
  for (const d of [priya, jan]) {
    const s = new Store(repoDbPath(d.repo));
    s.addSuggestion({ line: 'Run tests with pnpm test before finishing.', reason: 'r', source: 'review' });
    s.close();
  }

  expect(await syncRepo(priya.repo, priya.env)).toMatchObject({ repo: 'acme/web', mode: 'share', storedPrompts: 1 });
  expect(await syncRepo(jan.repo, jan.env)).toMatchObject({ mode: 'private', storedPrompts: 0 });

  const overview = await api('/api/overview?repo=acme/web', 'tok-jan');
  expect(overview.body).toMatchObject({ prompts: 2, toImprove: 2 });
  const prompts = await api('/api/prompts?repo=acme/web', 'tok-jan');
  expect(prompts.body.items.map((p: { text: string }) => p.text)).toEqual(['[NAME] wants jest here, ask [NAME]']);
  expect(JSON.stringify(prompts.body)).not.toMatch(/psharma|jdevries|dev-|developer/i);
  const mistakes = await api('/api/mistakes?repo=acme/web', 'tok-jan');
  expect(mistakes.body.items[0]).toMatchObject({ ruleId: 'gen/test-runner', count: 2, severity: 'warn' });
  expect(mistakes.body.items[0].guidance).toMatch(/runner this project uses/);

  // Private mode keeps AGENTS.md lines local: one developer sharing a line is not a team suggestion yet.
  expect((await api('/api/suggestions?repo=acme/web', 'tok-priya')).body.items).toEqual([]);
  main(['privacy', 'share'], () => {}, jan.env, jan.repo);
  await syncRepo(jan.repo, jan.env);
  const suggestions = await api('/api/suggestions?repo=acme/web', 'tok-priya');
  expect(suggestions.body.items).toHaveLength(1);
  main(['privacy', 'private'], () => {}, jan.env, jan.repo);
  await syncRepo(jan.repo, jan.env);
  const approved = await api(`/api/suggestions/${suggestions.body.items[0].id}/approve?repo=acme/web`, 'tok-priya', 'POST');
  expect(approved.body.status).toBe('pr-opened');
  expect(github.prs.at(-1)).toMatchObject({ repo: 'acme/web', token: 'tok-priya' });

  expect((await api('/api/overview?repo=acme/web', 'tok-out')).status).toBe(403);

  // Deleting locally removes the prompt on the next sync; going private removes all shared text.
  main(['delete', 'p1aaaaaa'], () => {}, priya.env, priya.repo);
  capture(priya.repo, 'p2cccccccccccccc', 'second prompt');
  await syncRepo(priya.repo, priya.env);
  expect((await api('/api/prompts?repo=acme/web', 'tok-jan')).body.items.map((p: { id: string }) => p.id)).toEqual(['p2cccccccccccccc']);
  main(['privacy', 'private'], () => {}, priya.env, priya.repo);
  await syncRepo(priya.repo, priya.env);
  expect((await api('/api/prompts?repo=acme/web', 'tok-jan')).body.items).toEqual([]);
  expect((await api('/api/overview?repo=acme/web', 'tok-jan')).body.prompts).toBe(2);
});

test('a prompt another developer owns on the server is not recorded as delivered, and is sent once it is free', async () => {
  const owner = developer('tok-priya', 'Priya Sharma');
  const other = developer('tok-jan', 'Jan de Vries');
  for (const d of [owner, other]) main(['privacy', 'share'], () => {}, d.env, d.repo);
  capture(owner.repo, 'shared0000000000', 'explain the router setup');
  await syncRepo(owner.repo, owner.env);

  capture(other.repo, 'shared0000000000', 'explain the router setup');
  capture(other.repo, 'own0000000000000', 'explain the guards setup');
  expect(await syncRepo(other.repo, other.env)).toMatchObject({ storedPrompts: 1 });
  const synced = () => {
    const store = new Store(repoDbPath(other.repo));
    try {
      return [...store.syncedHashes().keys()].sort();
    } finally {
      store.close();
    }
  };
  expect(synced()).toEqual(['own0000000000000']);

  // The owner withdraws its copy; the other developer's next sync sends it.
  main(['privacy', 'private'], () => {}, owner.env, owner.repo);
  await syncRepo(owner.repo, owner.env);
  main(['privacy', 'share'], () => {}, other.env, other.repo);
  expect(await syncRepo(other.repo, other.env)).toMatchObject({ storedPrompts: 1 });
  expect(synced()).toEqual(['own0000000000000', 'shared0000000000']);
});
