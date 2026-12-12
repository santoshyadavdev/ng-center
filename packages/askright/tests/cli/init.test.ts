import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { main } from '../../src/cli/main.js';
import { repoDbPath, statePath } from '../../src/config/paths.js';
import { StateStore, Store } from '../../src/store/index.js';
import { tempRepo } from '../helpers/repo.js';

let env: Record<string, string>;
let out: string[];
const run = (cwd: string, ...argv: string[]) => main(argv, (s) => void out.push(s), env, cwd);
const text = () => out.join('');

beforeEach(() => {
  const root = mkdtempSync(join(tmpdir(), 'ngc-init-'));
  env = { ASKRIGHT_HOME: join(root, 'state'), ASKRIGHT_AGENT_HOME: join(root, 'home') };
  out = [];
});

test('sets up a fresh repo and creates .gitignore', () => {
  const repo = tempRepo({ 'pyproject.toml': '' });
  expect(run(repo, 'init')).toBe(0);
  expect(existsSync(repoDbPath(repo))).toBe(true);
  expect(readFileSync(join(repo, '.gitignore'), 'utf8')).toBe('.askright/data/\n');
  expect(text()).toContain(`Set up askright in ${repo}`);
  expect(text()).toContain('Added .askright/data/ to .gitignore');
  expect(text()).toContain('askright scan');
});

test('running init twice is fine and says so', () => {
  const repo = tempRepo();
  run(repo, 'init');
  out = [];
  expect(run(repo, 'init')).toBe(0);
  expect(text()).toContain('already set up');
  expect(text()).not.toContain('to .gitignore');
  expect(readFileSync(join(repo, '.gitignore'), 'utf8')).toBe('.askright/data/\n');
});

test('appends to an existing .gitignore, and leaves one that already covers the folder', () => {
  const a = tempRepo({ '.gitignore': 'node_modules' });
  run(a, 'init');
  expect(readFileSync(join(a, '.gitignore'), 'utf8')).toBe('node_modules\n.askright/data/\n');

  const b = tempRepo({ '.gitignore': 'dist/\n/.askright\n' });
  run(b, 'init');
  expect(readFileSync(join(b, '.gitignore'), 'utf8')).toBe('dist/\n/.askright\n');
});

test('outside a git repo it exits 1 and creates nothing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ngc-nogit-'));
  writeFileSync(join(dir, 'package.json'), '{}');
  expect(run(dir, 'init')).toBe(1);
  expect(text()).toContain('not inside a git repository');
  expect(existsSync(join(dir, '.askright'))).toBe(false);
});

test('--repo pointing at a subfolder sets up the repo root', () => {
  const repo = tempRepo({ 'src/app/': '' });
  const elsewhere = mkdtempSync(join(tmpdir(), 'ngc-elsewhere-'));
  expect(run(elsewhere, 'init', '--repo', join(repo, 'src/app'))).toBe(0);
  expect(existsSync(repoDbPath(repo))).toBe(true);
});

test('init resets checkpoints for the repo unless --no-history', () => {
  const repo = tempRepo();
  const seed = () => {
    const state = new StateStore(statePath(env));
    state.setCheckpoint('/logs/a.jsonl', 'claude-code', 1);
    state.setReposForSource('/logs/a.jsonl', [repo]);
    state.close();
  };
  const checkpoint = () => {
    const state = new StateStore(statePath(env));
    const value = state.getCheckpoint('/logs/a.jsonl');
    state.close();
    return value;
  };

  seed();
  run(repo, 'init', '--no-history');
  expect(checkpoint()).toBe(1);
  expect(text()).not.toContain('earlier prompts');

  out = [];
  run(repo, 'init');
  expect(checkpoint()).toBeNull();
  expect(text()).toContain('earlier prompts');
});

test('--no-history keeps prompts from before init out, even when an old log changes later', () => {
  const repo = tempRepo();
  const dir = join(env.ASKRIGHT_AGENT_HOME!, '.claude', 'projects', '-r');
  mkdirSync(dir, { recursive: true });
  const line = (sessionId: string, timestamp: string, content: string) =>
    JSON.stringify({ type: 'user', sessionId, timestamp, cwd: repo, message: { role: 'user', content } });
  const log = join(dir, 'log.jsonl');
  writeFileSync(log, `${line('old', '2020-01-01T00:00:00.000Z', 'fix the old thing')}\n`);
  run(repo, 'scan');
  run(repo, 'init', '--no-history');
  appendFileSync(log, `${line('new', new Date(Date.now() + 1000).toISOString(), 'fix the new thing')}\n`);
  utimesSync(log, new Date(), new Date(Date.now() + 5000));
  run(repo, 'scan');

  const store = new Store(repoDbPath(repo));
  expect(store.listEvents().map((e) => e.text)).toEqual(['fix the new thing']);
  store.close();

  out = [];
  run(repo, 'init');
  run(repo, 'scan');
  const again = new Store(repoDbPath(repo));
  expect(again.listEvents().map((e) => e.text).sort()).toEqual(['fix the new thing', 'fix the old thing']);
  again.close();
});

test('a .gitignore that cannot be written leaves the repo not set up', () => {
  const repo = tempRepo({ '.gitignore/': '' });
  expect(run(repo, 'init')).toBe(1);
  expect(existsSync(repoDbPath(repo))).toBe(false);
});

test('--repo pointing at a missing folder is a usage error', () => {
  const repo = tempRepo();
  expect(run(repo, 'init', '--repo', join(repo, 'nope'))).toBe(2);
  expect(text()).toContain('No such folder');
});
