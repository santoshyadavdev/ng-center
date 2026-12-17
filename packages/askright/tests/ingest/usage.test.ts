import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, test } from 'vitest';
import { formatTokens, usageLines } from '../../src/core/index.js';
import { usageTotals } from '../../src/dashboard/data.js';
import { readClaudeCode } from '../../src/ingest/claude-code.js';
import { codex } from '../../src/ingest/codex.js';
import { buildEvents } from '../../src/ingest/index.js';
import { READER_VERSION, StateStore, Store, type StoredEvent } from '../../src/store/index.js';

function jsonl(lines: object[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'askright-usage-'));
  const file = join(dir, 's.jsonl');
  writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  return file;
}

const base = { sessionId: 's1', cwd: '/work/shop' };
const user = (text: string, ts: string) => ({ ...base, type: 'user', timestamp: ts, message: { content: text } });
const reply = (id: string, ts: string, text: string, usage: object) => ({
  ...base,
  type: 'assistant',
  timestamp: ts,
  message: { id, model: 'claude-opus-5-5', content: [{ type: 'text', text }], usage },
});
const u = (input: number, output: number, cacheRead = 0, cacheWrite = 0) => ({
  input_tokens: input,
  output_tokens: output,
  cache_read_input_tokens: cacheRead,
  cache_creation_input_tokens: cacheWrite,
});

test('formats token counts', () => {
  expect([950, 84_400, 1_250_000, 18_000_000].map(formatTokens)).toEqual(['950', '84k', '1.3M', '18M']);
});

test('counts each Claude Code response once, with its last record, and splits first answer from corrections', () => {
  const file = jsonl([
    user('fix the failing test', '2026-12-01T10:00:00Z'),
    // One response written as two records (one per content block); the usage repeats, the last is final.
    reply('msg_1', '2026-12-01T10:00:05Z', 'Looking.', u(10, 100, 1000, 0)),
    reply('msg_1', '2026-12-01T10:00:06Z', 'Done.', u(10, 200, 1000, 0)),
    user('no, the one in auth.guard.spec.ts', '2026-12-01T10:01:00Z'),
    reply('msg_2', '2026-12-01T10:01:05Z', 'Fixed.', u(5, 300, 2000, 500)),
    user('add a search box to the header', '2026-12-01T10:05:00Z'),
    reply('msg_3', '2026-12-01T10:05:05Z', 'Added.', u(1, 50, 0, 0)),
  ]);
  const { turns } = readClaudeCode(file);
  expect(turns.filter((t) => t.signal === 'usage')).toHaveLength(3);

  const [first, second] = buildEvents(turns);
  expect(first!.outcome).toBe('retried');
  expect(first!.usage).toEqual({
    first: { input: 10, output: 200, cacheRead: 1000, cacheWrite: 0 },
    corrections: { input: 5, output: 300, cacheRead: 2000, cacheWrite: 500 },
  });
  expect(second!.usage).toEqual({ first: { input: 1, output: 50, cacheRead: 0, cacheWrite: 0 }, corrections: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } });
  // A usage record is not a reply: it doesn't change the outcome.
  expect(second!.outcome).toBe('accepted');
});

test('a response with no text still counts as a reply, and its usage is kept', () => {
  const file = jsonl([
    user('refactor the store', '2026-12-01T10:00:00Z'),
    { ...base, type: 'assistant', timestamp: '2026-12-01T10:00:01Z', message: { id: 'm', content: [], usage: u(1, 1) } },
  ]);
  const [event] = buildEvents(readClaudeCode(file).turns);
  expect(event!.outcome).toBe('accepted');
  expect(event!.usage!.first.output).toBe(1);
});

test('records without usage, or with zero tokens, leave usage missing', () => {
  const file = jsonl([
    user('hello there, explain the router', '2026-12-01T10:00:00Z'),
    { ...base, type: 'assistant', timestamp: '2026-12-01T10:00:01Z', message: { content: [{ type: 'text', text: 'Sure.' }] } },
    reply('m2', '2026-12-01T10:00:02Z', 'More.', u(0, 0)),
  ]);
  const [event] = buildEvents(readClaudeCode(file).turns);
  expect(event!.usage).toBeUndefined();
});

test('Codex token counts become usage, with cached input split out', () => {
  const root = mkdtempSync(join(tmpdir(), 'askright-codex-usage-'));
  const folder = join(root, '.codex', 'sessions');
  mkdirSync(folder, { recursive: true });
  const lines = [
    { timestamp: '2026-10-04T09:00:00.000Z', type: 'turn_context', payload: { cwd: '/work/shop', model: 'gpt-5-codex' } },
    { timestamp: '2026-10-04T09:00:01.000Z', type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'add a cart badge' }] } },
    { timestamp: '2026-10-04T09:00:05.000Z', type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Added.' }] } },
    {
      timestamp: '2026-10-04T09:00:06.000Z',
      type: 'event_msg',
      payload: { type: 'token_count', info: { last_token_usage: { input_tokens: 18516, cached_input_tokens: 12288, cache_write_input_tokens: 0, output_tokens: 41 } } },
    },
  ];
  writeFileSync(join(folder, 'rollout-2026-10-04T09-00-00-0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  const [event] = buildEvents(codex.read(codex.discover(root)[0]!).turns);
  expect(event!.usage!.first).toEqual({ input: 6228, output: 41, cacheWrite: 0, cacheRead: 12288 });
});

test('a repeated Codex snapshot is counted once, but two equal responses count twice', () => {
  const root = mkdtempSync(join(tmpdir(), 'askright-codex-repeat-'));
  const folder = join(root, '.codex', 'sessions');
  mkdirSync(folder, { recursive: true });
  const count = (ts: string, total: number) => ({
    timestamp: ts,
    type: 'event_msg',
    payload: { type: 'token_count', info: { last_token_usage: { input_tokens: 0, cached_input_tokens: 0, cache_write_input_tokens: 0, output_tokens: 100 }, total_token_usage: { total_tokens: total } } },
  });
  const say = (ts: string, role: 'user' | 'assistant', text: string) => ({
    timestamp: ts,
    type: 'response_item',
    payload: { type: 'message', role, content: [{ type: role === 'user' ? 'input_text' : 'output_text', text }] },
  });
  const lines = [
    { timestamp: '2026-10-04T09:00:00.000Z', type: 'turn_context', payload: { cwd: '/work/shop' } },
    say('2026-10-04T09:00:01.000Z', 'user', 'add a cart badge'),
    say('2026-10-04T09:00:05.000Z', 'assistant', 'Added.'),
    count('2026-10-04T09:00:06.000Z', 100),
    // A different response with the same counts: the running total moves, so it counts.
    count('2026-10-04T09:00:07.000Z', 200),
    say('2026-10-04T09:01:00.000Z', 'user', 'now write the changelog entry for it'),
    // A rate-limit update repeats the last snapshot after the next prompt: the total hasn't moved, so it's skipped.
    count('2026-10-04T09:01:01.000Z', 200),
    say('2026-10-04T09:01:05.000Z', 'assistant', 'Written.'),
  ];
  writeFileSync(join(folder, 'rollout-2026-10-04T09-00-00-0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5c.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  const [first, second] = buildEvents(codex.read(codex.discover(root)[0]!).turns);
  expect(first!.usage!.first.output).toBe(200);
  expect(second!.usage).toBeUndefined();
});

test('a token count that is missing or not a whole number of 0 or more reads as 0, and the rest still count', () => {
  const file = jsonl([
    user('fix the failing test', '2026-12-01T10:00:00Z'),
    reply('msg_1', '2026-12-01T10:00:05Z', 'Done.', { input_tokens: -3, output_tokens: 120, cache_read_input_tokens: 1.5, cache_creation_input_tokens: 'many' }),
  ]);
  const [event] = buildEvents(readClaudeCode(file).turns);
  expect(event!.usage!.first).toEqual({ input: 0, output: 120, cacheRead: 0, cacheWrite: 0 });
});

test('a malformed Codex total or info block is ignored instead of dropping the line', () => {
  const root = mkdtempSync(join(tmpdir(), 'askright-codex-bad-'));
  const folder = join(root, '.codex', 'sessions');
  mkdirSync(folder, { recursive: true });
  const last = { input_tokens: 10, cached_input_tokens: 0, cache_write_input_tokens: 0, output_tokens: 5 };
  const lines = [
    { timestamp: '2026-10-04T09:00:01.000Z', type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'add a cart badge' }] } },
    { timestamp: '2026-10-04T09:00:05.000Z', type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Added.' }] } },
    // total_token_usage has the wrong shape: the usage still counts.
    { timestamp: '2026-10-04T09:00:06.000Z', type: 'event_msg', payload: { type: 'token_count', info: { last_token_usage: last, total_token_usage: 'n/a' } } },
    // info isn't an object: nothing counts, and nothing breaks.
    { timestamp: '2026-10-04T09:00:07.000Z', type: 'event_msg', payload: { type: 'token_count', info: 'n/a' } },
  ];
  writeFileSync(join(folder, 'rollout-2026-10-04T09-00-00-0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5d.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  const { turns, skipped } = codex.read(codex.discover(root)[0]!);
  expect(skipped).toBe(0);
  const [event] = buildEvents(turns);
  expect(event!.usage!.first).toEqual({ input: 10, output: 5, cacheWrite: 0, cacheRead: 0 });
});

test('usage is stored and read back, and an older database gains the column', () => {
  const dir = mkdtempSync(join(tmpdir(), 'askright-usage-db-'));
  const path = join(dir, 'db.sqlite');
  const old = new DatabaseSync(path);
  old.exec(`create table events (id text primary key, agent text not null, session_id text not null, timestamp text not null,
    repo text, text text not null, follow_ups text not null, outcome text not null, source text, interruptions integer not null default 0)`);
  old.close();

  const store = new Store(path);
  const usage = { first: { input: 1, output: 2, cacheWrite: 3, cacheRead: 4 }, corrections: { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 } };
  store.saveEvent({ id: 'a1b2c3d4e5f6', agent: 'claude-code', sessionId: 's', timestamp: '2026-12-01T10:00:00Z', repo: '/r', text: 'x', followUps: [], outcome: 'accepted', usage }, []);
  store.saveEvent({ id: 'b1b2c3d4e5f6', agent: 'copilot', sessionId: 's', timestamp: '2026-12-01T10:00:00Z', repo: '/r', text: 'y', followUps: [], outcome: 'accepted' }, []);
  const byId = Object.fromEntries(store.listEvents().map((e) => [e.id, e.usage]));
  expect(byId['a1b2c3d4e5f6']).toEqual(usage);
  expect(byId['b1b2c3d4e5f6']).toBeUndefined();
  store.close();

  // A row written by a pre-release build that also stored a cost: only the token counts come back.
  const raw = new DatabaseSync(path);
  raw.prepare("update events set usage = ? where id = 'a1b2c3d4e5f6'").run(JSON.stringify({ first: { ...usage.first, costUsd: 0.5 }, corrections: { ...usage.corrections, costUsd: 0 } }));
  raw.close();
  const again = new Store(path);
  expect(again.listEvents().find((e) => e.id === 'a1b2c3d4e5f6')!.usage).toEqual(usage);
  again.close();
});

test('only checkpoints from this reader count, so logs an older build reread are read again', () => {
  const dir = mkdtempSync(join(tmpdir(), 'askright-usage-state-'));
  const path = join(dir, 'state.sqlite');
  // A build from before token usage wrote its checkpoint in the old table, and keeps doing so after this one runs.
  const before = new DatabaseSync(path);
  before.exec('create table checkpoints (source text primary key, adapter text not null, mtime_ms real not null)');
  before.exec("insert into checkpoints values ('/a.jsonl', 'claude-code', 1)");
  before.close();

  const state = new StateStore(path);
  expect(state.getCheckpoint('/a.jsonl')).toBeNull();
  state.setCheckpoint('/a.jsonl', 'claude-code', 2);
  expect(new StateStore(path).getCheckpoint('/a.jsonl')).toBe(2);

  // The older build rereads a changed log (its events lose usage) and records the new time in its own table only.
  const old = new DatabaseSync(path);
  old.exec("update checkpoints set mtime_ms = 3 where source = '/a.jsonl'");
  // A checkpoint from another reader version doesn't count either.
  old.exec("insert into reader_checkpoints values ('/b.jsonl', 'codex', 5, 0)");
  old.close();
  const again = new StateStore(path);
  expect(again.getCheckpoint('/a.jsonl')).not.toBe(3);
  expect(again.getCheckpoint('/b.jsonl')).toBeNull();
  expect(READER_VERSION).toBeGreaterThanOrEqual(1);
});

test('report lines show tokens, and the likely saving when there is a rewrite', () => {
  const usage = {
    first: { input: 0, output: 32_000, cacheWrite: 0, cacheRead: 0 },
    corrections: { input: 0, output: 52_000, cacheWrite: 0, cacheRead: 0 },
  };
  expect(usageLines(usage, false)).toEqual(['Used 84k tokens, 52k on corrections']);
  expect(usageLines(usage, true)[1]).toBe('With the rewrite: likely ~32k tokens, saving ~52k (62%)');
  const clean = { first: usage.first, corrections: { ...usage.corrections, output: 0 } };
  expect(usageLines(clean, true)).toEqual(['Used 32k tokens', 'With the rewrite: no measured saving, this prompt needed no corrections']);
  // Corrections that recorded no tokens are not "no corrections".
  expect(usageLines(clean, true, true)[1]).toBe('With the rewrite: no measured saving, no tokens were recorded for its corrections');
});

test('overview totals add up tokens over the prompts that have usage', () => {
  const z = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 };
  const ev = (id: string, usage?: StoredEvent['usage']): StoredEvent => ({
    id, agent: 'claude-code', sessionId: 's', timestamp: '2026-12-01T10:00:00Z', repo: null, text: 'x', followUps: [], outcome: 'accepted', findings: [],
    ...(usage ? { usage } : {}),
  });
  const t = usageTotals([ev('a', { first: { ...z, output: 100 }, corrections: { ...z, output: 50 } }), ev('b', { first: { ...z, output: 10 }, corrections: z }), ev('c')]);
  expect(t).toEqual({ prompts: 2, tokens: 160, correctionTokens: 50 });
  expect(usageTotals([ev('c')])).toBeUndefined();
});
