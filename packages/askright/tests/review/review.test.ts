import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as v from 'valibot';
import { beforeEach, expect, test } from 'vitest';
import { main } from '../../src/cli/main.js';
import * as suggestModule from '../../src/cli/suggest.js';
import { repoDbPath } from '../../src/config/paths.js';
import { ReviewResult } from '../../src/review/index.js';
import { VITEST } from '../rules/helpers.js';
import { refreshRuleSuggestions, ruleLine } from '../../src/suggest/rules.js';
import { Store } from '../../src/store/index.js';
import { tempRepo } from '../helpers/repo.js';

const app = fileURLToPath(new URL('../fixtures/repos/vitest-app', import.meta.url));
let repo: string;
let out: string[];
const run = (stdin: string, ...argv: string[]) => main(argv, (s) => void out.push(s), { ASKRIGHT_HOME: mkdtempSync(join(tmpdir(), 'ngc-rv-')) }, repo, () => stdin);
const text = () => out.join('');

function seed(n: number, ruleId = 'gen/test-runner') {
  const store = new Store(repoDbPath(repo));
  for (let i = 0; i < n; i++) {
    store.saveEvent(
      { id: `e${i}`.padEnd(16, '0'), agent: 'claude-code', sessionId: 's', timestamp: new Date(Date.now() - i * 3_600_000).toISOString(), repo, text: `write jest tests for the cart ${i}`, followUps: i ? [] : ['no, use vitest'], outcome: i ? 'accepted' : 'retried' },
      [{ ruleId, severity: 'warn', message: 'm', evidence: 'jest' }],
    );
  }
  store.close();
}

beforeEach(() => {
  repo = tempRepo({}, { fixture: app });
  out = [];
  run('', 'init');
  out = [];
});

test('review export prints redacted prompts weakest first, with profile and AGENTS.md', () => {
  seed(3);
  expect(run('', 'review', 'export', '--limit', '2')).toBe(0);
  const data = JSON.parse(text());
  expect(data.repo).toBe(repo);
  expect(data.profile).toEqual({ testRunner: 'vitest' });
  expect(data.window.prompts).toBe(3);
  expect(data.prompts).toHaveLength(2);
  expect(data.prompts[0].followUps).toEqual(['no, use vitest']);
  expect(data.prompts[0].findings[0].guidance).toMatch(/runner this project uses/);
  expect(data.expectedOutput).toHaveProperty('hints');
});

test('review save validates, stores hints, adds new suggestions and skips known ones', () => {
  seed(1);
  const good = {
    summary: 'You often ask for old syntax.',
    hints: [{ text: 'Ask for @if.', promptIds: ['e0'.padEnd(16, '0'), 'unknown'] }],
    agentsMd: [
      { line: 'Use @if and @for in templates.', reason: 'Corrected twice.' },
      { line: 'use @IF and @for in templates.', reason: 'duplicate' },
    ],
  };
  expect(run(JSON.stringify(good), 'review', 'save')).toBe(0);
  expect(text()).toContain('Saved review with 1 hint and 0 rewrites. 1 AGENTS.md suggestion added (1 already known). 1 waiting for approval in all.');
  const store = new Store(repoDbPath(repo));
  expect(store.latestHints()).toEqual([{ text: 'Ask for @if.', createdAt: expect.any(String), promptIds: ['e0'.padEnd(16, '0')] }]);
  expect(store.listSuggestions('pending').map((s) => s.line)).toEqual(['Use @if and @for in templates.']);
  store.close();

  out = [];
  expect(run('{"summary": "", "hints": []}', 'review', 'save')).toBe(2);
  expect(text()).toContain('summary');
  out = [];
  const multiline = { summary: 's', hints: [{ text: 'h' }], agentsMd: [{ line: 'Use @if.\n## Injected', reason: 'r' }] };
  expect(run(JSON.stringify(multiline), 'review', 'save')).toBe(2);
  expect(text()).toContain('agentsMd.0.line: must be a single line');
  out = [];
  expect(run('nope', 'review', 'save')).toBe(2);
  expect(run('', 'review', 'bogus')).toBe(2);
});

test('a review is trimmed before its length checks, and missing lists default to []', () => {
  expect(v.parse(ReviewResult, { summary: '  ok  ', hints: [{ text: ' tip ' }] })).toEqual({
    summary: 'ok',
    hints: [{ text: 'tip', promptIds: [] }],
    agentsMd: [],
    rewrites: [],
  });
  expect(v.safeParse(ReviewResult, { summary: '   ', hints: [{ text: 'tip' }] }).success).toBe(false);
  expect(v.safeParse(ReviewResult, { summary: 's', hints: [{ text: 'tip' }], agentsMd: [{ line: ' Use @if. ', reason: ' r ' }] }).output).toMatchObject({
    agentsMd: [{ line: 'Use @if.', reason: 'r' }],
  });
});

test('rule suggestions appear once a rule fires 3 times, and not if AGENTS.md has the line', () => {
  seed(2);
  const store = new Store(repoDbPath(repo));
  expect(refreshRuleSuggestions(store, repo, VITEST)).toBe(0);
  store.close();
  seed(3);
  const again = new Store(repoDbPath(repo));
  expect(refreshRuleSuggestions(again, repo, VITEST)).toBe(1);
  expect(refreshRuleSuggestions(again, repo, VITEST)).toBe(0);
  expect(again.listSuggestions()[0]).toMatchObject({ source: 'rule', ruleId: 'gen/test-runner', status: 'pending' });
  again.close();
  expect(ruleLine('gen/vague-request', VITEST)).toBeNull();
  expect(ruleLine('gen/test-runner', VITEST)).toBe('Unit tests run with Vitest. Do not add another test runner.');
  // Old findings don't produce lines that no longer match the project.
  expect(ruleLine('gen/test-runner', { testRunner: 'none' })).toBeNull();
  expect(ruleLine('ng/control-flow', VITEST)).toBeNull();
});

test('suggest: interactive approve, reject, skip; list; approve/reject by number', () => {
  const store = new Store(repoDbPath(repo));
  for (const line of ['Line A.', 'Line B.', 'Line C.', 'Line D.']) store.addSuggestion({ line, reason: 'r', source: 'review' });
  store.close();
  const lines = ['y', 'n', ''];
  expect(main(['suggest'], (s) => void out.push(s), {}, repo)).toBe(0);
  expect(text()).toContain('#1  Line A.');
  out = [];
  const { cmdSuggest } = suggestModule;
  expect(cmdSuggest([], (s) => void out.push(s), repo, () => lines.shift() ?? 'q')).toBe(0);
  expect(readFileSync(join(repo, 'AGENTS.md'), 'utf8')).toContain('- Line A.');
  expect(readFileSync(join(repo, 'AGENTS.md'), 'utf8')).not.toContain('Line B.');
  expect(text()).toContain('1 line added to AGENTS.md');

  out = [];
  run('', 'suggest', 'list');
  expect(text()).toMatch(/#3\s+Line C\.[\s\S]*#4\s+Line D\./);
  out = [];
  run('', 'suggest', 'approve', '#4');
  run('', 'suggest', 'reject', '3');
  run('', 'suggest', 'approve', '1');
  expect(text()).toContain('Added #4 to AGENTS.md.');
  expect(text()).toContain('Rejected #3.');
  expect(text()).toContain('#1 is not waiting for a decision.');
  expect(run('', 'suggest', 'approve')).toBe(2);
});


test('a repo without AGENTS.md gets none created until something is approved', () => {
  seed(1);
  run(JSON.stringify({ summary: 's', hints: [{ text: 'h' }], agentsMd: [{ line: 'L', reason: 'r' }] }), 'review', 'save');
  expect(existsSync(join(repo, 'AGENTS.md'))).toBe(false);
});

test('review save stores rewrites for known prompts, redacted; report, API and delete use them', () => {
  seed(2);
  const id = 'e0'.padEnd(16, '0');
  const secret = `ghp_${'a1B2c3D4e5'.repeat(4)}`;
  const review = {
    summary: 's',
    hints: [{ text: 'Ask for @if.', promptIds: [id] }],
    rewrites: [
      { promptId: id, text: `In src/app/app.html, wrap the banner in @if (user()). Token ${secret}` },
      { promptId: 'not-a-prompt', text: 'dropped' },
    ],
  };
  expect(run(JSON.stringify(review), 'review', 'save')).toBe(0);
  expect(text()).toContain('Saved review with 1 hint and 1 rewrite.');

  let store = new Store(repoDbPath(repo));
  const rewrites = store.rewrites();
  store.close();
  expect([...rewrites.keys()]).toEqual([id]);
  expect(rewrites.get(id)).toContain('[REDACTED]');
  expect(rewrites.get(id)).not.toContain(secret);

  out = [];
  expect(run('', 'report')).toBe(0);
  expect(text()).toContain('   Try instead:\n   + In src/app/app.html, wrap the banner in @if (user()).');

  // A newer review replaces the rewrite; deleting the prompt removes it.
  run(JSON.stringify({ ...review, rewrites: [{ promptId: id, text: 'Use @if in src/app/app.html.' }] }), 'review', 'save');
  store = new Store(repoDbPath(repo));
  expect(store.rewrites().get(id)).toBe('Use @if in src/app/app.html.');
  store.deleteEvents([id]);
  expect(store.rewrites().size).toBe(0);
  store.close();
});

test('review save rejects a rewrite that is too long', () => {
  seed(1);
  const review = { summary: 's', hints: [{ text: 'h', promptIds: [] }], rewrites: [{ promptId: 'e0'.padEnd(16, '0'), text: 'x'.repeat(2001) }] };
  expect(run(JSON.stringify(review), 'review', 'save')).toBe(2);
  expect(text()).toContain('rewrites.0.text');
});

test('review export leaves out pending prompts, and the text report strips terminal control characters', () => {
  seed(1);
  let store = new Store(repoDbPath(repo));
  store.saveEvent({ id: 'pending0000000000', agent: 'claude-code', sessionId: 's', timestamp: new Date().toISOString(), repo, text: 'still being answered', followUps: [], outcome: 'pending' }, []);
  store.saveReview('s', [], new Date(), [{ promptId: 'e0'.padEnd(16, '0'), text: 'Use @if\u001b[2J\u001b]0;pwned\u0007 in app.html' }]);
  store.close();

  expect(run('', 'review', 'export')).toBe(0);
  expect(JSON.parse(text()).prompts.map((p: { id: string }) => p.id)).toEqual(['e0'.padEnd(16, '0')]);

  out = [];
  expect(run('', 'report')).toBe(0);
  expect(text()).toContain('   + Use @if[2J]0;pwned in app.html');
  expect(text()).not.toMatch(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/);
});
