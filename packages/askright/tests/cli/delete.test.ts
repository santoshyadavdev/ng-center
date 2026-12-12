import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { main } from '../../src/cli/main.js';
import { repoDbPath } from '../../src/config/paths.js';
import { Store } from '../../src/store/index.js';
import { tempRepo } from '../helpers/repo.js';

let env: Record<string, string>;
let out: string[];
let repo: string;
const run = (...argv: string[]) => main(argv, (s) => void out.push(s), env, repo);
const text = () => out.join('');

function ids(): string[] {
  out = [];
  run('report', '--json');
  return (JSON.parse(text()).prompts as Array<{ id: string }>).map((p) => p.id).sort();
}

beforeEach(() => {
  const root = mkdtempSync(join(tmpdir(), 'ngc-del-'));
  env = { ASKRIGHT_HOME: join(root, 'state'), ASKRIGHT_AGENT_HOME: join(root, 'home') };
  repo = tempRepo({ 'package.json': '{}' });
  const dir = join(env.ASKRIGHT_AGENT_HOME!, '.claude', 'projects', '-r');
  mkdirSync(dir, { recursive: true });
  const ts = new Date().toISOString();
  // Short prompts trigger gen/vague-request, so `report` lists them (it only shows prompts with something to improve).
  const lines = ['fix the router', 'fix the forms', 'fix the build'].flatMap((p, i) => [
    { type: 'user', sessionId: `s${i}`, timestamp: ts, cwd: repo, message: { role: 'user', content: p } },
    { type: 'assistant', sessionId: `s${i}`, timestamp: ts, cwd: repo, message: { role: 'assistant', content: [{ type: 'text', text: 'ok' }] } },
  ]);
  writeFileSync(join(dir, 'log.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  out = [];
  run('init');
  run('scan');
  out = [];
});

test('deletes one prompt by full id and by prefix, and they stay deleted', () => {
  const [a, b, c] = ids();
  out = [];
  expect(run('delete', a!)).toBe(0);
  expect(text()).toContain('Deleted 1 prompt.');
  out = [];
  expect(run('delete', b!.slice(0, 10))).toBe(0);
  expect(ids()).toEqual([c]);

  run('scan', '--rebuild');
  expect(ids()).toEqual([c]);
});

test('bad ids delete nothing and exit 2', () => {
  const all = ids();
  out = [];
  expect(run('delete', 'abc')).toBe(2);
  expect(text()).toContain('too short');
  out = [];
  expect(run('delete', 'ffffffffffff', all[0]!)).toBe(2);
  expect(text()).toContain('No prompt has an id starting with "ffffffffffff"');
  expect(text()).toContain('Nothing was deleted.');
  expect(ids()).toEqual(all);
});

test('an ambiguous prefix is refused', () => {
  const store = new Store(repoDbPath(repo));
  const base = { agent: 'claude-code' as const, sessionId: 'x', timestamp: new Date().toISOString(), repo, followUps: [], outcome: 'accepted' as const };
  store.saveEvent({ ...base, id: 'abcdef01', text: 'one' }, []);
  store.saveEvent({ ...base, id: 'abcdef02', text: 'two' }, []);
  store.close();
  out = [];
  expect(run('delete', 'abcdef')).toBe(2);
  expect(text()).toContain('"abcdef" matches 2 prompts');
  out = [];
  expect(run('delete', 'abcdef01')).toBe(0);
});

test('--all needs --yes', () => {
  out = [];
  expect(run('delete', '--all')).toBe(0);
  expect(text()).toContain('would permanently delete 3 prompts');
  expect(ids()).toHaveLength(3);

  out = [];
  expect(run('delete', '--all', '--yes')).toBe(0);
  expect(text()).toContain('Deleted 3 prompts.');
  expect(ids()).toEqual([]);
  run('scan', '--rebuild');
  expect(ids()).toEqual([]);
});

test('usage errors', () => {
  expect(run('delete')).toBe(2);
  out = [];
  expect(run('delete', '--all', 'abcdef')).toBe(2);
});

test('in a repo without init it says what to do', () => {
  repo = tempRepo();
  out = [];
  expect(run('delete', 'abcdef')).toBe(1);
  expect(text()).toContain('askright init');
});
