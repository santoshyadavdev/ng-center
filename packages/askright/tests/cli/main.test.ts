import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, expect, test } from 'vitest';
import { main } from '../../src/cli/main.js';
import { tempRepo } from '../helpers/repo.js';

const app = fileURLToPath(new URL('../fixtures/repos/vitest-app', import.meta.url));
let env: Record<string, string>;
let out: string[];
let repo: string;
let cwd: string;
const write = (s: string) => void out.push(s);
const run = (...argv: string[]) => main(argv, write, env, cwd);
const text = () => out.join('');

function claudeLog(name: string, sessionId: string, dir: string, prompt: string) {
  const projectDir = join(env.ASKRIGHT_AGENT_HOME!, '.claude', 'projects', name);
  mkdirSync(projectDir, { recursive: true });
  const ts = new Date().toISOString();
  const lines = [
    { type: 'user', sessionId, timestamp: ts, cwd: dir, message: { role: 'user', content: prompt } },
    { type: 'assistant', sessionId, timestamp: ts, cwd: dir, message: { role: 'assistant', content: [{ type: 'text', text: 'Done.' }] } },
  ];
  writeFileSync(join(projectDir, `${sessionId}.jsonl`), lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
}

beforeEach(() => {
  const root = mkdtempSync(join(tmpdir(), 'ngc-cli-'));
  env = { ASKRIGHT_HOME: join(root, 'state'), ASKRIGHT_AGENT_HOME: join(root, 'home') };
  out = [];
  repo = tempRepo({}, { fixture: app });
  cwd = repo;
  claudeLog('-work-app', 's1', repo, 'Write jest tests for `cart.ts`');
});

test('init, scan, then report --json end to end', () => {
  expect(run('init')).toBe(0);
  out = [];
  expect(run('scan')).toBe(0);
  expect(text()).toMatch(/claude-code\s+1 sources?\s+1 events?/);

  out = [];
  expect(run('report', '--json', '--since', '7d')).toBe(0);
  const report = JSON.parse(text());
  expect(report.prompts).toHaveLength(1);
  expect(report.prompts[0].repo).toBe(repo);
  expect(report.prompts[0].findings.map((f: { ruleId: string }) => f.ruleId)).toEqual(['gen/test-runner']);
});

test('scan skips repos without init and reports the count', () => {
  expect(run('scan')).toBe(0);
  expect(text()).toMatch(/claude-code\s+1 source\s+0 events\s+0 skipped\s+1 in repos without askright init/);
});

test('report text with short ids, html file and filters', () => {
  run('init');
  run('scan');
  out = [];
  expect(run('report')).toBe(0);
  expect(text()).toContain('gen/test-runner');
  expect(text()).toMatch(/id [0-9a-f]{8}\n/);

  out = [];
  expect(run('report', '--agent', 'cursor')).toBe(0);
  expect(text()).toBe('No prompts matched the filters.\n');

  const file = join(env.ASKRIGHT_HOME!, 'report.html');
  mkdirSync(env.ASKRIGHT_HOME!, { recursive: true });
  out = [];
  expect(run('report', '--html', file)).toBe(0);
  expect(readFileSync(file, 'utf8')).toContain('gen/test-runner');
  expect(text()).toContain(file);
});

test('an empty repo database still hints at scan even with filters', () => {
  run('init');
  out = [];
  expect(run('report', '--agent', 'cursor')).toBe(0);
  expect(text()).toContain('askright scan');
});

test('report in a repo without init, or outside git, says what to do and exits 1', () => {
  expect(run('report')).toBe(1);
  expect(text()).toContain('Run `askright init`');

  out = [];
  cwd = mkdtempSync(join(tmpdir(), 'ngc-nogit-'));
  expect(run('report')).toBe(1);
  expect(text()).toContain('not inside a git repository');
});

test('report --repo accepts relative paths, trailing slashes and subfolders', () => {
  run('init');
  claudeLog('-work-app-src-cart', 's2', join(repo, 'src', 'cart'), 'Add mocha tests for `cart.ts`');
  run('scan');
  cwd = mkdtempSync(join(tmpdir(), 'ngc-elsewhere-'));
  const sub = join(repo, 'src', 'cart');
  for (const arg of [relative(cwd, repo), relative(cwd, sub), `${repo}/`, `${sub}/`]) {
    out = [];
    expect(run('report', '--json', '--repo', arg)).toBe(0);
    expect(JSON.parse(text()).prompts.map((p: { repo: string }) => p.repo)).toEqual([repo, repo]);
  }
});

test('rebuild re-reads everything', () => {
  run('init');
  run('scan');
  out = [];
  run('scan');
  expect(text()).toMatch(/claude-code\s+1 source\s+0 events/);
  out = [];
  run('scan', '--rebuild');
  expect(text()).toMatch(/claude-code\s+1 source\s+1 event\b/);
});

test('doctor reports the repo, adapters and the state path', () => {
  run('init');
  run('scan');
  out = [];
  expect(run('doctor')).toBe(0);
  expect(text()).toMatch(/claude-code\s+ok\s+1 source/);
  expect(text()).toContain(`repo: ${repo}`);
  expect(text()).toMatch(/1 stored prompt\s+0 deleted prompts/);
  expect(text()).toContain(env.ASKRIGHT_HOME!);

  out = [];
  cwd = mkdtempSync(join(tmpdir(), 'ngc-nogit-'));
  expect(run('doctor')).toBe(0);
  expect(text()).toContain('is not inside a git repository');
});

test('bad input exits with 2 and usage', () => {
  run('init');
  out = [];
  expect(run('nope')).toBe(2);
  expect(text()).toContain('Usage: askright');
  out = [];
  expect(run('report', '--since', 'yesterday')).toBe(2);
  expect(text()).toContain('--since');
  out = [];
  expect(run('report', '--since', '99999999999999d')).toBe(2);
  expect(text()).toContain('--since');
  out = [];
  expect(run('report', '--agent', 'vim')).toBe(2);
  out = [];
  expect(run('report', '--json', '--html', join(env.ASKRIGHT_HOME!, 'x.html'))).toBe(2);
  expect(text()).toMatch(/--json.*--html/);
  out = [];
  expect(run('help')).toBe(0);
  expect(text()).toContain('Usage: askright');
  expect(text()).toContain('delete');
});

test('I/O errors print one askright: line and exit 1', () => {
  run('init');
  run('scan');
  out = [];
  expect(run('report', '--html', '/nonexistent/dir/x.html')).toBe(1);
  expect(text()).toMatch(/^askright: .*ENOENT.*\/nonexistent\/dir\/x\.html.*\n$/);
  expect(text().trim().split('\n')).toHaveLength(1);
});

const cannotLockFiles = process.platform === 'win32' || process.getuid?.() === 0;

test.skipIf(cannotLockFiles)('scan prints the summary and exits 1 when an adapter reports an error', () => {
  run('init');
  out = [];
  const bad = join(env.ASKRIGHT_AGENT_HOME!, '.claude', 'projects', '-work-app', 'locked.jsonl');
  writeFileSync(bad, '');
  chmodSync(bad, 0o000);
  expect(run('scan')).toBe(1);
  expect(text()).toMatch(/claude-code\s+2 sources\s+1 event\s+0 skipped\s+error: .*locked\.jsonl/);
  expect(text()).toMatch(/copilot\s+/);
});

test('init in a package does not reset the workspace it belongs to', () => {
  const ws = tempRepo({ 'package.json': '{}', 'pnpm-lock.yaml': '', 'apps/web/package.json': '{}', 'tools/cli/package.json': '{}' });
  cwd = ws;
  expect(run('init', '--no-history')).toBe(0);
  const dbFile = join(ws, '.askright', 'data', 'askright.db');
  const before = readFileSync(dbFile);

  cwd = join(ws, 'apps', 'web');
  out = [];
  expect(run('init')).toBe(1);
  expect(text()).toContain('already set up');
  expect(text()).toContain(`askright init --repo ${ws}`);
  expect(readFileSync(dbFile).equals(before)).toBe(true);

  // A subfolder that is not a package re-initializes the workspace as before.
  mkdirSync(join(ws, 'docs'));
  cwd = join(ws, 'docs');
  expect(run('init', '--no-history')).toBe(0);
});
