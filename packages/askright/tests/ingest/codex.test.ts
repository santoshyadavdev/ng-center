import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { codex, codexPromptText } from '../../src/ingest/codex.js';
import { buildEvents } from '../../src/ingest/index.js';

const home = fileURLToPath(new URL('../fixtures/agent-home', import.meta.url));
const SID = '0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';

test('discovers rollout files under sessions', () => {
  expect(codex.discover(home)).toEqual([expect.stringMatching(new RegExp(`rollout-2026-10-03T10-00-00-${SID}\\.jsonl$`))]);
});

test('reads prompts and replies, skipping injected context, tool calls and event_msg duplicates', () => {
  const { turns, skipped } = codex.read(codex.discover(home)[0]!);
  expect(skipped).toBe(1);
  expect(turns.map((t) => [t.role, t.text])).toEqual([
    ['user', 'Add a cart badge to `HeaderComponent`'],
    ['assistant', "I'll look at the header first."],
    ['assistant', 'Added the badge.'],
    ['user', 'no, use a signal for the count instead'],
    ['assistant', 'Switched to a signal.'],
    ['user', 'Write tests for cart.ts that cover an empty cart'],
    ['assistant', 'Wrote 3 tests.'],
  ]);
  expect(turns.every((t) => t.agent === 'codex' && t.sessionId === SID)).toBe(true);
});

test('takes cwd from session_meta, then from each turn_context', () => {
  const { turns } = codex.read(codex.discover(home)[0]!);
  expect(turns[0]?.cwd).toBe('/work/shop');
  expect(turns.at(-1)?.cwd).toBe('/work/shop/apps/web');
});

test('a correction after a reply becomes a follow-up of the earlier prompt', () => {
  // The fixture's second turn runs in a subfolder of the same repo.
  const sameRepo = (a: string | null, b: string | null) => a?.startsWith('/work/shop') === true && b?.startsWith('/work/shop') === true;
  const events = buildEvents(codex.read(codex.discover(home)[0]!).turns, sameRepo);
  expect(events.map((e) => [e.text, e.followUps, e.outcome])).toEqual([
    ['Add a cart badge to `HeaderComponent`', ['no, use a signal for the count instead'], 'retried'],
    ['Write tests for cart.ts that cover an empty cart', [], 'accepted'],
  ]);
});

function codexHome(dir: string, name: string, lines: object[]): string {
  const root = mkdtempSync(join(tmpdir(), 'askright-codex-'));
  const folder = join(root, '.codex', dir);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, name), lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  return root;
}

const user = (text: string, ts = '2026-10-04T09:00:01.000Z') => ({
  timestamp: ts,
  type: 'response_item',
  payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] },
});

test('also discovers archived sessions, and ignores other files', () => {
  const root = codexHome('archived_sessions', 'rollout-2026-10-04T09-00-00-abc.jsonl', [user('Rename the cart service')]);
  writeFileSync(join(root, '.codex', 'archived_sessions', 'notes.jsonl'), '');
  expect(codex.discover(root)).toEqual([expect.stringMatching(/archived_sessions[\\/]rollout-2026-10-04T09-00-00-abc\.jsonl$/)]);
});

test('skips sessions Codex started for its own sub-agents', () => {
  const root = codexHome('sessions', 'rollout-x.jsonl', [
    { timestamp: '2026-10-04T09:00:00.000Z', type: 'session_meta', payload: { id: 's', cwd: '/w', source: { subagent: 'review' } } },
    user('Review the diff'),
  ]);
  expect(codex.read(codex.discover(root)[0]!).turns).toEqual([]);
});

test('older logs without item kinds: injected blocks are still dropped', () => {
  const root = codexHome('sessions', 'rollout-old.jsonl', [
    user('<user_instructions>\nUse pnpm\n</user_instructions>'),
    user('# AGENTS.md instructions for /w\n\nUse pnpm'),
    user('Fix the failing login test in auth.spec.ts'),
  ]);
  const { turns } = codex.read(codex.discover(root)[0]!);
  expect(turns.map((t) => t.text)).toEqual(['Fix the failing login test in auth.spec.ts']);
  expect(turns[0]?.cwd).toBeNull();
});

test('codexPromptText keeps only the request from IDE and attachment wrappers', () => {
  expect(codexPromptText('# Context from my IDE setup:\n\n## Active file: a.ts\n\n## My request for Codex:\nExplain a.ts\n')).toBe('Explain a.ts');
  expect(codexPromptText('# Files pasted by the user:\n\n## log.txt\n\nboom')).toBeNull();
  expect(codexPromptText('Use <app-root> as the host&#32;element')).toBe('Use <app-root> as the host element');
  expect(codexPromptText('&#0; stays')).toBe('&#0; stays');
});

test('keeps prompts the user wrote as markup, and only drops known injected envelopes', () => {
  expect(codexPromptText('<app-root></app-root>')).toBe('<app-root></app-root>');
  expect(codexPromptText('<environment_context>\n  <cwd>/w</cwd>\n</environment_context>')).toBeNull();
  expect(codexPromptText('<send_user_message_question_reply>yes</send_user_message_question_reply>')).toBeNull();
});

test('an ordinary prompt that mentions a "My request" heading is kept whole', () => {
  const text = 'Fix the PR template in .github/PULL_REQUEST_TEMPLATE.md\n## My request:\nshould stay as one section';
  expect(codexPromptText(text)).toBe(text);
});

test('lines with a missing or unparseable timestamp are skipped; the rest are stored as ISO', () => {
  const root = codexHome('sessions', 'rollout-ts.jsonl', [
    user('Add a guard to the admin route', 'not a date'),
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Add a resolver' }] } },
    user('Add a cart badge', '2026-10-04T09:00:01+02:00'),
  ]);
  const { turns, skipped } = codex.read(codex.discover(root)[0]!);
  expect(skipped).toBe(2);
  expect(turns.map((t) => [t.text, t.timestamp])).toEqual([['Add a cart badge', '2026-10-04T07:00:01.000Z']]);
});

test('an array session_meta payload is skipped as malformed', () => {
  const root = codexHome('sessions', 'rollout-arr.jsonl', [{ timestamp: '2026-10-04T09:00:00.000Z', type: 'session_meta', payload: [] }, user('Add a cart badge')]);
  const { turns, skipped } = codex.read(codex.discover(root)[0]!);
  expect(skipped).toBe(1);
  expect(turns.map((t) => t.text)).toEqual(['Add a cart badge']);
});
