import { existsSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import type { ProjectProfile, RawTurn } from '../../src/core/index.js';
import type { Adapter } from '../../src/ingest/index.js';
import { scan, sourceMtime, type ScanOptions } from '../../src/pipeline/scan.js';
import { StateStore, Store } from '../../src/store/index.js';
import { tempRepo } from '../helpers/repo.js';
import { VITEST } from '../rules/helpers.js';

const turn = (sessionId: string, index: number, role: RawTurn['role'], text: string, cwd: string | null = '/work/app'): RawTurn => ({
  agent: 'claude-code',
  sessionId,
  index,
  timestamp: `2026-10-03T08:00:0${index}.000Z`,
  role,
  text,
  cwd,
});

function fakeAdapter(reads: Record<string, () => { turns: RawTurn[]; skipped: number }>, calls: string[] = []): Adapter {
  return {
    id: 'claude-code',
    discover: () => Object.keys(reads),
    read: (source) => {
      calls.push(source);
      return reads[source]!();
    },
  };
}

const NOW = () => new Date('2026-10-03T09:00:00.000Z');

/** In-memory repo stores; only repos listed in `initialized` are set up. */
function repos(...initialized: string[]) {
  const stores = new Map(initialized.map((r) => [r, new Store(':memory:')]));
  const opened: string[] = [];
  return {
    store: (repo: string) => stores.get(repo)!,
    opened,
    openRepo: (repo: string) => (opened.push(repo), stores.get(repo) ?? null),
  };
}

function setup(reads: Parameters<typeof fakeAdapter>[0], over: Partial<ScanOptions> = {}, initialized = ['/work/app']) {
  const calls: string[] = [];
  const r = repos(...initialized);
  const opts: ScanOptions = {
    state: new StateStore(':memory:'),
    openRepo: r.openRepo,
    adapters: [fakeAdapter(reads, calls)],
    home: '/home',
    root: (cwd) => cwd,
    profile: () => VITEST,
    envValues: () => [],
    mtime: () => 1,
    now: NOW,
    ...over,
  };
  return { opts, calls, repos: r };
}

test('ingests events, applies rules with the repo profile and records stats', () => {
  const profiles: string[] = [];
  const { opts, repos: r } = setup(
    {
      '/logs/a.jsonl': () => ({ turns: [turn('a', 0, 'user', 'Write jest tests for `cart.ts`'), turn('a', 1, 'assistant', 'ok')], skipped: 1 }),
      '/logs/b.jsonl': () => {
        throw new Error('bad file');
      },
    },
    { profile: (repo: string): ProjectProfile => (profiles.push(repo), VITEST) },
  );

  const result = scan(opts);

  expect(result.adapters).toEqual([
    {
      adapter: 'claude-code',
      sources: 2,
      events: 1,
      skipped: 1,
      outsideRepo: 0,
      notInitialized: 0,
      error: '/logs/b.jsonl: bad file',
      scannedAt: '2026-10-03T09:00:00.000Z',
    },
  ]);
  expect(profiles).toEqual(['/work/app']);
  const [event] = r.store('/work/app').listEvents();
  expect(event?.repo).toBe('/work/app');
  expect(event?.findings.map((f) => f.ruleId)).toEqual(['gen/test-runner']);
  expect(opts.state.listAdapterStats()).toEqual(result.adapters);
});

test('one log with prompts for two repos fills both repo databases', () => {
  const { opts, repos: r } = setup(
    {
      '/logs/a.jsonl': () => ({
        turns: [turn('a', 0, 'user', 'explain the router setup here', '/work/app'), turn('b', 0, 'user', 'explain the build setup here', '/work/api')],
        skipped: 0,
      }),
    },
    {},
    ['/work/app', '/work/api'],
  );
  scan(opts);
  expect(r.store('/work/app').listEvents().map((e) => e.text)).toEqual(['explain the router setup here']);
  expect(r.store('/work/api').listEvents().map((e) => e.text)).toEqual(['explain the build setup here']);
  expect(opts.state.reposForSource('/logs/a.jsonl')).toEqual(['/work/api', '/work/app']);
});

test('prompts for repos without askright init, or outside any repo, are dropped and counted', () => {
  const { opts, repos: r } = setup(
    {
      '/logs/a.jsonl': () => ({
        turns: [
          turn('a', 0, 'user', 'explain the router setup here', '/work/app'),
          turn('b', 0, 'user', 'explain the build setup here', '/work/other'),
          turn('c', 0, 'user', 'explain my dotfiles here', '/home/me'),
          turn('d', 0, 'user', 'a prompt with no cwd at all', null),
        ],
        skipped: 0,
      }),
    },
    { root: (cwd) => (cwd.startsWith('/work/') ? cwd : null) },
  );
  const [stats] = scan(opts).adapters;
  expect(stats).toMatchObject({ events: 1, outsideRepo: 2, notInitialized: 1 });
  expect(r.store('/work/app').countEvents()).toBe(1);
  expect(opts.state.reposForSource('/logs/a.jsonl')).toEqual(['/work/app', '/work/other']);
});

test('a repo that is not initialized gets no .askright folder', () => {
  const repo = tempRepo({ 'package.json': '{}' });
  const state = new StateStore(':memory:');
  const adapter = fakeAdapter({ '/logs/a.jsonl': () => ({ turns: [turn('a', 0, 'user', 'explain the router setup here', repo)], skipped: 0 }) });
  scan({ state, openRepo: () => null, adapters: [adapter], home: '/home', mtime: () => 1, now: NOW });
  expect(existsSync(join(repo, '.askright'))).toBe(false);
});

test('secrets and .env values are redacted before storage, including rule evidence', () => {
  const token = `ghp_${'a1B2c3D4e5'.repeat(4)}`;
  const { opts, repos: r } = setup(
    {
      '/logs/a.jsonl': () => ({
        turns: [
          turn('a', 0, 'user', `fix it using ${token} and s3cr3t-db-pass-value`),
          turn('a', 1, 'assistant', 'ok'),
          turn('a', 2, 'user', `no, the token is ${token}`),
        ],
        skipped: 0,
      }),
    },
    { envValues: () => ['s3cr3t-db-pass-value'] },
  );
  scan(opts);
  const stored = JSON.stringify(r.store('/work/app').listEvents());
  expect(stored).not.toContain(token);
  expect(stored).not.toContain('s3cr3t-db-pass-value');
  expect(stored).toContain('[REDACTED]');
});

test('skips unchanged sources, re-reads changed ones, rebuild starts fresh', () => {
  let mtime = 1;
  const { opts, calls, repos: r } = setup(
    { '/logs/a.jsonl': () => ({ turns: [turn('a', 0, 'user', 'explain the router setup in this app')], skipped: 0 }) },
    { mtime: () => mtime },
  );

  scan(opts);
  scan(opts);
  expect(calls).toHaveLength(1);

  mtime = 2;
  scan(opts);
  expect(calls).toHaveLength(2);

  scan({ ...opts, rebuild: true });
  expect(calls).toHaveLength(3);
  expect(r.store('/work/app').listEvents()).toHaveLength(1);
});

test('deleted prompts stay deleted after a re-scan and a rebuild', () => {
  let mtime = 1;
  const { opts, repos: r } = setup(
    {
      '/logs/a.jsonl': () => ({
        turns: [turn('a', 0, 'user', 'explain the router setup here'), turn('a', 1, 'assistant', 'ok'), turn('a', 2, 'user', 'and explain the guards')],
        skipped: 0,
      }),
    },
    { mtime: () => mtime },
  );
  scan(opts);
  const store = r.store('/work/app');
  const [first] = store.listEvents().filter((e) => e.text === 'explain the router setup here');
  store.deleteEvents([first!.id]);

  mtime = 2;
  scan(opts);
  scan({ ...opts, rebuild: true });
  expect(store.listEvents().map((e) => e.text)).toEqual(['and explain the guards']);
});

test('after resetCheckpointsForRepo, the next scan imports older prompts for that repo', () => {
  const calls: string[] = [];
  const state = new StateStore(':memory:');
  const adapter = fakeAdapter({ '/logs/a.jsonl': () => ({ turns: [turn('a', 0, 'user', 'explain the router setup here')], skipped: 0 }) }, calls);
  const base = { state, adapters: [adapter], home: '/home', root: (cwd: string) => cwd, mtime: () => 1, now: NOW };

  scan({ ...base, openRepo: () => null });
  const store = new Store(':memory:');
  scan({ ...base, openRepo: () => store });
  expect(store.countEvents()).toBe(0);

  state.resetCheckpointsForRepo('/work/app');
  scan({ ...base, openRepo: () => store });
  expect(store.countEvents()).toBe(1);
  expect(calls).toHaveLength(2);
});

test('a repo that no longer gets prompts from a source is cleared of them', () => {
  let cwd = '/work/app';
  let mtime = 1;
  const { opts, repos: r } = setup(
    { '/logs/a.jsonl': () => ({ turns: [turn('a', 0, 'user', 'explain the router setup here', cwd)], skipped: 0 }) },
    { mtime: () => mtime },
    ['/work/app', '/work/api'],
  );
  scan(opts);
  cwd = '/work/api';
  mtime = 2;
  scan(opts);
  expect(r.store('/work/app').countEvents()).toBe(0);
  expect(r.store('/work/api').countEvents()).toBe(1);
});

test('each repo store is opened once per scan', () => {
  const { opts, repos: r } = setup({
    '/logs/a.jsonl': () => ({ turns: [turn('a', 0, 'user', 'explain the router setup here')], skipped: 0 }),
    '/logs/b.jsonl': () => ({ turns: [turn('b', 0, 'user', 'explain the forms setup here')], skipped: 0 }),
  });
  scan(opts);
  expect(r.opened).toEqual(['/work/app']);
});

test('an adapter whose discover throws is reported and others still run', () => {
  const broken: Adapter = {
    id: 'cursor',
    discover: () => {
      throw new Error('no access');
    },
    read: () => ({ turns: [], skipped: 0 }),
  };
  const { opts } = setup({ '/logs/a.jsonl': () => ({ turns: [turn('a', 0, 'user', 'hello there agent friend')], skipped: 0 }) });
  const result = scan({ ...opts, adapters: [broken, ...opts.adapters] });
  expect(result.adapters.map((a) => [a.adapter, a.error, a.events])).toEqual([
    ['cursor', 'discover: no access', 0],
    ['claude-code', null, 1],
  ]);
});

test('sourceMtime uses the newer of a file and its -wal sibling', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ngc-wal-'));
  const db = join(dir, 'state.vscdb');
  writeFileSync(db, '');
  utimesSync(db, 100, 100);
  expect(sourceMtime(db)).toBe(100_000);

  writeFileSync(`${db}-wal`, '');
  utimesSync(`${db}-wal`, 200, 200);
  expect(sourceMtime(db)).toBe(200_000);

  utimesSync(db, 300, 300);
  expect(sourceMtime(db)).toBe(300_000);
});

test('a re-read source with fewer events leaves no stale rows', () => {
  let turns = [
    turn('a', 0, 'user', 'Write jest tests for `cart.ts`'),
    turn('a', 1, 'assistant', 'ok'),
    turn('a', 2, 'user', 'now explain the router setup in this app'),
  ];
  let mtime = 1;
  const { opts, repos: r } = setup({ '/logs/a.jsonl': () => ({ turns, skipped: 0 }) }, { mtime: () => mtime });

  scan(opts);
  expect(r.store('/work/app').listEvents()).toHaveLength(2);

  turns = [turn('a', 0, 'user', 'explain the router setup in this app please')];
  mtime = 2;
  scan(opts);
  const events = r.store('/work/app').listEvents();
  expect(events.map((e) => e.text)).toEqual(['explain the router setup in this app please']);
  expect(events[0]?.findings).toEqual([]);
});

test('a source that fails is not counted or checkpointed, and is re-read on the next scan', () => {
  const { opts, calls, repos: r } = setup({
    '/logs/a.jsonl': () => ({ turns: [turn('a', 0, 'user', 'explain the router setup in this app')], skipped: 2 }),
  });
  const store = r.store('/work/app');
  const replace = store.replaceSource.bind(store);
  let fail = true;
  store.replaceSource = (source, entries) => {
    if (fail) throw new Error('disk I/O error');
    replace(source, entries);
  };

  const first = scan(opts);
  expect(first.adapters[0]).toMatchObject({ events: 0, skipped: 0, error: '/logs/a.jsonl: disk I/O error' });
  expect(opts.state.getCheckpoint('/logs/a.jsonl')).toBeNull();

  fail = false;
  const second = scan(opts);
  expect(calls).toEqual(['/logs/a.jsonl', '/logs/a.jsonl']);
  expect(second.adapters[0]).toMatchObject({ events: 1, skipped: 2, error: null });
  expect(opts.state.getCheckpoint('/logs/a.jsonl')).toBe(1);
});

test('a failure saving adapter stats does not abort the remaining adapters', () => {
  const { opts, repos: r } = setup({
    '/logs/b.jsonl': () => ({ turns: [turn('b', 0, 'user', 'explain the router setup in this app')], skipped: 0 }),
  });
  const first = { ...fakeAdapter({ '/logs/a.jsonl': () => ({ turns: [], skipped: 0 }) }), id: 'cursor' as const };
  const save = opts.state.setAdapterStats.bind(opts.state);
  opts.state.setAdapterStats = (s) => {
    if (s.adapter === 'cursor') throw new Error('database is locked');
    save(s);
  };

  const result = scan({ ...opts, adapters: [first, ...opts.adapters] });

  expect(result.adapters.map((a) => [a.adapter, a.error])).toEqual([
    ['cursor', 'stats: database is locked'],
    ['claude-code', null],
  ]);
  expect(r.store('/work/app').listEvents()).toHaveLength(1);
});

test('a session started in a subdirectory is stored and profiled under its repo root', () => {
  const app = fileURLToPath(new URL('../fixtures/repos/vitest-app', import.meta.url));
  const repo = tempRepo({}, { fixture: app });
  const store = new Store(':memory:');
  const sub = join(repo, 'src', 'cart');
  const adapter = fakeAdapter({
    '/logs/a.jsonl': () => ({ turns: [turn('a', 0, 'user', 'Write jest tests for `cart.ts`', sub), turn('a', 1, 'assistant', 'ok', sub)], skipped: 0 }),
  });

  scan({ state: new StateStore(':memory:'), openRepo: (r) => (r === repo ? store : null), adapters: [adapter], home: '/home', mtime: () => 1, now: NOW });

  const [event] = store.listEvents();
  expect(event?.repo).toBe(repo);
  expect(event?.findings.map((f) => f.ruleId)).toEqual(['gen/test-runner']);
});

test('resolves each cwd to a root once per scan', () => {
  const lookups: string[] = [];
  const profiles: string[] = [];
  const { opts } = setup(
    {
      '/logs/a.jsonl': () => ({
        turns: [turn('a', 0, 'user', 'explain the router setup here'), turn('a', 1, 'assistant', 'ok'), turn('a', 2, 'user', 'and the guards too please')],
        skipped: 0,
      }),
      '/logs/b.jsonl': () => ({ turns: [turn('b', 0, 'user', 'explain the forms setup here')], skipped: 0 }),
    },
    { root: (cwd) => (lookups.push(cwd), '/work/app'), profile: (repo) => (profiles.push(repo), VITEST) },
  );
  scan(opts);
  expect(lookups).toEqual(['/work/app']);
  expect(profiles).toEqual(['/work/app']);
});

/** One log with two prompts, scanned once into /work/app, then again after its folder resolves to /work/new. */
function moveOwner(initialized: string[], setupNew: (store: Store, old: Store) => void = () => {}) {
  let owner = '/work/app';
  let mtime = 1;
  const turns = [
    turn('a', 0, 'user', 'explain the router setup here'),
    turn('a', 1, 'assistant', 'ok'),
    turn('a', 2, 'user', 'and the guards setup too please'),
  ];
  const { opts, repos: r } = setup({ '/logs/a.jsonl': () => ({ turns, skipped: 0 }) }, { root: () => owner, mtime: () => mtime }, ['/work/app', ...initialized]);
  scan(opts);
  expect(r.store('/work/app').listEvents()).toHaveLength(2);
  if (initialized.includes('/work/new')) setupNew(r.store('/work/new'), r.store('/work/app'));
  owner = '/work/new';
  mtime = 2;
  const result = scan(opts);
  return { r, opts, result, turns, bump: () => (mtime += 1) };
}

test('prompts that move to a repo that is not set up stay in the repo that stored them', () => {
  const { r, opts, result } = moveOwner([]);
  expect(r.store('/work/app').listEvents().map((e) => e.text).sort()).toEqual(['and the guards setup too please', 'explain the router setup here']);
  expect(result.adapters[0]?.notInitialized).toBe(2);
  expect(opts.state.reposForSource('/logs/a.jsonl').sort()).toEqual(['/work/app', '/work/new']);
});

test('prompts the new repo rejects by its no-history cutoff stay in the old repo; the rest move', () => {
  const { r } = moveOwner(['/work/new'], (store) => store.setImportSince('2026-10-03T08:00:01.000Z'));
  expect(r.store('/work/app').listEvents().map((e) => e.text)).toEqual(['explain the router setup here']);
  expect(r.store('/work/new').listEvents().map((e) => e.text)).toEqual(['and the guards setup too please']);
});

test('prompts move completely once the new repo takes them', () => {
  const { r } = moveOwner(['/work/new']);
  expect(r.store('/work/app').listEvents()).toEqual([]);
  expect(r.store('/work/new').listEvents()).toHaveLength(2);
});

test('a prompt deleted in the new repo is not kept in the old one', () => {
  const { r } = moveOwner(['/work/new'], (store, old) => {
    const id = old.listEvents().find((e) => e.text.startsWith('explain'))!.id;
    store.deleteEvents([id]);
  });
  expect(r.store('/work/app').listEvents()).toEqual([]);
  expect(r.store('/work/new').listEvents().map((e) => e.text)).toEqual(['and the guards setup too please']);
});

test('a kept prompt that later disappears from its source is removed', () => {
  const { r, opts, turns, bump } = moveOwner([]);
  turns.splice(2, 1);
  bump();
  scan(opts);
  expect(r.store('/work/app').listEvents().map((e) => e.text)).toEqual(['explain the router setup here']);
  turns.length = 0;
  bump();
  scan(opts);
  expect(r.store('/work/app').listEvents()).toEqual([]);
});
