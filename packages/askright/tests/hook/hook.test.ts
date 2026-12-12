import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { main } from '../../src/cli/main.js';
import { readLocalSettings } from '../../src/config/local.js';
import { repoDbPath, statePath } from '../../src/config/paths.js';
import { onStop, onUserPrompt } from '../../src/hook/index.js';
import { StateStore, Store } from '../../src/store/index.js';
import { tempRepo } from '../helpers/repo.js';

let env: Record<string, string>;
let repo: string;
let transcript: string;
const TOKEN = `ghp_${'a1B2c3D4e5'.repeat(4)}`;

function events() {
  const store = new Store(repoDbPath(repo));
  try {
    return store.listEvents();
  } finally {
    store.close();
  }
}

beforeEach(() => {
  const root = mkdtempSync(join(tmpdir(), 'ngc-hook-'));
  env = { ASKRIGHT_HOME: join(root, 'state'), ASKRIGHT_AGENT_HOME: join(root, 'home') };
  repo = tempRepo({ 'package.json': '{}', 'src/': '' });
  transcript = join(root, 'session.jsonl');
  writeFileSync(transcript, '');
});

const init = () => main(['init'], () => {}, env, repo);

test('stays silent and stores nothing in a repo without init', () => {
  expect(onUserPrompt({ session_id: 's', transcript_path: transcript, cwd: repo, prompt: 'fix the router' })).toEqual({ stdout: null });
  expect(existsSync(join(repo, '.askright'))).toBe(false);
  expect(onUserPrompt({ session_id: 's', transcript_path: transcript, cwd: mkdtempSync(join(tmpdir(), 'x-')), prompt: 'hi' })).toEqual({ stdout: null });
});

test('stores the prompt redacted as pending, from a subfolder, and shows the notice once', () => {
  init();
  const first = onUserPrompt({ session_id: 's', transcript_path: transcript, cwd: join(repo, 'src'), prompt: `fix it with ${TOKEN}` });
  expect(JSON.parse(first.stdout!).systemMessage).toContain('askright is capturing your prompts');
  expect(readLocalSettings(repo)).toMatchObject({ noticeShown: true, mode: 'private' });

  const second = onUserPrompt({ session_id: 's', transcript_path: transcript, cwd: repo, prompt: 'fix the router' });
  expect(second.stdout).toBeNull();

  const stored = events();
  expect(stored.map((e) => e.text).sort()).toEqual(['fix it with [REDACTED]', 'fix the router']);
  expect(stored.every((e) => e.outcome === 'pending')).toBe(true);
  expect(stored.find((e) => e.text === 'fix the router')?.findings.map((f) => f.ruleId)).toContain('gen/vague-request');
});

test('respects init --no-history only for older prompts, and skips noise', () => {
  main(['init', '--no-history'], () => {}, env, repo);
  onUserPrompt({ session_id: 's', transcript_path: transcript, cwd: repo, prompt: 'too early' }, new Date('2000-01-01'));
  onUserPrompt({ session_id: 's', transcript_path: transcript, cwd: repo, prompt: '   ' });
  onUserPrompt({ session_id: 's', transcript_path: transcript, cwd: repo, prompt: 'fix the router' });
  expect(events().map((e) => e.text)).toEqual(['fix the router']);
});

test('missing fields and broken setups never throw', () => {
  init();
  expect(onUserPrompt({})).toEqual({ stdout: null });
  expect(onUserPrompt({ cwd: repo })).toEqual({ stdout: null });
  expect(onStop({ cwd: repo })).toEqual({ stdout: null });
  writeFileSync(join(repo, '.askright', 'data', 'askright.db'), 'not a database');
  expect(onUserPrompt({ session_id: 's', transcript_path: transcript, cwd: repo, prompt: 'fix the router' })).toEqual({ stdout: null });
  expect(readFileSync(join(repo, '.askright', 'data', 'hook.log'), 'utf8')).toContain('Error');
});

test('Stop replaces pending events with complete ones from the session log, without touching scan stats', () => {
  init();
  onUserPrompt({ session_id: 's1', transcript_path: transcript, cwd: repo, prompt: 'fix the router' });
  const ts = new Date().toISOString();
  const lines = [
    { type: 'user', sessionId: 's1', timestamp: ts, cwd: repo, message: { role: 'user', content: 'fix the router' } },
    { type: 'assistant', sessionId: 's1', timestamp: ts, cwd: repo, message: { role: 'assistant', content: [{ type: 'text', text: 'Done.' }] } },
    { type: 'user', sessionId: 's1', timestamp: ts, cwd: repo, message: { role: 'user', content: 'no, use the standalone router instead' } },
  ];
  writeFileSync(transcript, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');

  expect(onStop({ session_id: 's1', transcript_path: transcript, cwd: repo }, env)).toEqual({ stdout: null });

  const stored = events();
  expect(stored).toHaveLength(1);
  expect(stored[0]).toMatchObject({ text: 'fix the router', outcome: 'retried', followUps: ['no, use the standalone router instead'] });
  const state = new StateStore(statePath(env));
  expect(state.listAdapterStats()).toEqual([]);
  state.close();
});

test('askright hook reads stdin, prints only the notice JSON, and exits 0 on bad input', () => {
  init();
  const out: string[] = [];
  const run = (stdin: string, ...argv: string[]) => main(['hook', ...argv], (s) => void out.push(s), env, repo, () => stdin);
  expect(run(JSON.stringify({ session_id: 's', transcript_path: transcript, cwd: repo, prompt: 'fix the router' }), 'user-prompt')).toBe(0);
  expect(JSON.parse(out.join('')).systemMessage).toContain('private mode');
  out.length = 0;
  expect(run('not json', 'user-prompt')).toBe(0);
  expect(run('{}', 'unknown')).toBe(0);
  expect(out).toEqual([]);
});

test('askright privacy shows and switches the mode', () => {
  const out: string[] = [];
  const run = (...argv: string[]) => main(['privacy', ...argv], (s) => void out.push(s), env, repo);
  expect(run()).toBe(1);
  init();
  out.length = 0;
  expect(run()).toBe(0);
  expect(out.join('')).toContain('private:');
  expect(run('share')).toBe(0);
  expect(readLocalSettings(repo).mode).toBe('share');
  expect(run('loud')).toBe(2);
});

test('local settings survive a corrupt file by falling back to defaults', () => {
  mkdirSync(join(repo, '.askright', 'data'), { recursive: true });
  writeFileSync(join(repo, '.askright', 'data', 'local.json'), '{oops');
  expect(readLocalSettings(repo)).toEqual({ mode: 'private', noticeShown: false, hints: false });
});

test('a prompt deleted while pending does not come back when Claude stops, but a new one in the same session does', () => {
  init();
  onUserPrompt({ session_id: 's1', transcript_path: transcript, cwd: repo, prompt: 'fix the router with my secret plan' });
  const pending = events()[0]!;
  expect(pending.outcome).toBe('pending');
  main(['delete', pending.id.slice(0, 8)], () => {}, env, repo);
  const ts = new Date().toISOString();
  const line = (content: string, role = 'user') =>
    JSON.stringify({ type: role, sessionId: 's1', timestamp: ts, cwd: repo, message: { role, content: role === 'user' ? content : [{ type: 'text', text: content }] } });
  writeFileSync(transcript, [line('fix the router with my secret plan'), line('Done.', 'assistant'), line('now add a test for the cart service')].join('\n') + '\n');
  onStop({ session_id: 's1', transcript_path: transcript, cwd: repo }, env);
  onStop({ session_id: 's1', transcript_path: transcript, cwd: repo }, env);
  expect(events().map((e) => e.text)).toEqual(['now add a test for the cart service']);
  main(['scan', '--rebuild'], () => {}, env, repo);
  expect(events().map((e) => e.text)).not.toContain('fix the router with my secret plan');
});

test('the notice matches the current privacy mode', () => {
  init();
  main(['privacy', 'share'], () => {}, env, repo);
  const notice = JSON.parse(onUserPrompt({ session_id: 's', transcript_path: transcript, cwd: repo, prompt: 'fix the router' }).stdout!).systemMessage;
  expect(notice).toContain('You are in sharing mode');
  expect(notice).not.toContain('private mode');
  expect(readLocalSettings(repo)).toMatchObject({ mode: 'share', noticeShown: true });
});

test('Stop logs a transcript it cannot read to hook.log', () => {
  init();
  onStop({ session_id: 's1', transcript_path: join(repo, 'missing.jsonl'), cwd: repo }, env);
  expect(readFileSync(join(repo, '.askright', 'data', 'hook.log'), 'utf8')).toMatch(/Stop: .*missing\.jsonl/);
});

test('live hints: off by default, shown for warn findings when on, never for clean prompts', () => {
  init();
  const send = (prompt: string) => onUserPrompt({ session_id: 's', transcript_path: transcript, cwd: repo, prompt });
  const message = (r: { stdout: string | null }) => (r.stdout === null ? null : (JSON.parse(r.stdout) as { systemMessage: string }).systemMessage);

  send('first prompt shows the capture notice only'); // the one-time notice
  expect(send('fix it').stdout).toBeNull();

  const out: string[] = [];
  expect(main(['hints', 'on'], (s) => out.push(s), env, repo)).toBe(0);
  expect(out.join('')).toMatch(/^Hints are now on/);
  expect(readLocalSettings(repo).hints).toBe(true);

  const hint = message(send('fix it'));
  expect(hint).toContain('askright: this prompt could be clearer next time.');
  expect(hint).toContain('Prompt is very short');
  expect(hint).toContain('askright hints off');
  // `info` findings alone (no target, no acceptance) are not worth interrupting for.
  expect(send('add a delete button to the user list page').stdout).toBeNull();

  expect(main(['hints', 'off'], () => {}, env, repo)).toBe(0);
  expect(send('fix it').stdout).toBeNull();
  expect(main(['hints', 'maybe'], () => {}, env, repo)).toBe(2);
});

test('live hints: the first prompt can show the notice and a hint together', () => {
  init();
  main(['hints', 'on'], () => {}, env, repo);
  const r = onUserPrompt({ session_id: 's', transcript_path: transcript, cwd: repo, prompt: 'fix it' });
  const msg = (JSON.parse(r.stdout!) as { systemMessage: string }).systemMessage;
  expect(msg).toMatch(/^askright is capturing your prompts/);
  expect(msg).toContain('this prompt could be clearer');
});
