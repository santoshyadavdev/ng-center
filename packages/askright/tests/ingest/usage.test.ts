import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, test } from 'vitest';
import { priceOf, responseUsage, usageLines } from '../../src/core/index.js';
import { readClaudeCode } from '../../src/ingest/claude-code.js';
import { codex } from '../../src/ingest/codex.js';
import { buildEvents } from '../../src/ingest/index.js';
import { READER_VERSION, StateStore, Store } from '../../src/store/index.js';

function jsonl(lines: object[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'askright-usage-'));
  const file = join(dir, 's.jsonl');
  writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  return file;
}

const base = { sessionId: 's1', cwd: '/work/shop' };
const user = (text: string, ts: string) => ({ ...base, type: 'user', timestamp: ts, message: { content: text } });
const reply = (id: string, ts: string, text: string, usage: object, model = 'claude-opus-5-5') => ({
  ...base,
  type: 'assistant',
  timestamp: ts,
  message: { id, model, content: [{ type: 'text', text }], usage },
});
const u = (input: number, output: number, cacheRead = 0, cacheWrite = 0) => ({
  input_tokens: input,
  output_tokens: output,
  cache_read_input_tokens: cacheRead,
  cache_creation_input_tokens: cacheWrite,
});

test('prices by the longest matching model prefix, with date suffixes and fast mode', () => {
  expect(priceOf('claude-opus-5-5')).toMatchObject({ input: 4, output: 20 });
  expect(priceOf('claude-opus-5')).toMatchObject({ input: 5 });
  expect(priceOf('claude-haiku-4-5-20251001')).toMatchObject({ input: 1 });
  expect(priceOf('gpt-5-codex')).toBeNull();
  expect(priceOf(undefined)).toBeNull();
  // 1M input at $4 + 1M output at $20 + 1M 1h writes at $8 + 1M cache reads at $0.20.
  const counts = { input: 1e6, output: 1e6, cacheWrite5m: 0, cacheWrite1h: 1e6, cacheRead: 1e6 };
  expect(responseUsage('claude-opus-5-5', counts).costUsd).toBeCloseTo(32.2);
  expect(responseUsage('claude-opus-5-5', counts, true).costUsd).toBeCloseTo(64.4);
  expect(responseUsage('gpt-5', counts).costUsd).toBeNull();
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
  expect(first!.usage!.first).toMatchObject({ input: 10, output: 200, cacheRead: 1000, cacheWrite: 0 });
  expect(first!.usage!.corrections).toMatchObject({ input: 5, output: 300, cacheRead: 2000, cacheWrite: 500 });
  // 10 x $4 + 200 x $20 + 1000 x $0.20, per million tokens.
  expect(first!.usage!.first.costUsd).toBeCloseTo((10 * 4 + 200 * 20 + 1000 * 0.2) / 1e6, 10);
  expect(second!.usage!.first).toMatchObject({ input: 1, output: 50 });
  expect(second!.usage!.corrections).toMatchObject({ input: 0, output: 0 });
  // A usage record is not a reply: it doesn't change the outcome.
  expect(second!.outcome).toBe('accepted');
});

test('a response with no text still counts as a reply, and its usage is kept', () => {
  const file = jsonl([
    user('refactor the store', '2026-12-01T10:00:00Z'),
    { ...base, type: 'assistant', timestamp: '2026-12-01T10:00:01Z', message: { id: 'm', model: 'claude-opus-5-5', content: [], usage: u(1, 1) } },
  ]);
  const [event] = buildEvents(readClaudeCode(file).turns);
  expect(event!.outcome).toBe('accepted');
  expect(event!.usage!.first.output).toBe(1);
});

test('records without usage, or with zero tokens, leave usage missing', () => {
  const file = jsonl([
    user('hello there, explain the router', '2026-12-01T10:00:00Z'),
    { ...base, type: 'assistant', timestamp: '2026-12-01T10:00:01Z', message: { content: [{ type: 'text', text: 'Sure.' }] } },
    reply('m2', '2026-12-01T10:00:02Z', 'More.', u(0, 0), '<synthetic>'),
  ]);
  const [event] = buildEvents(readClaudeCode(file).turns);
  expect(event!.usage).toBeUndefined();
});

test('Codex token counts become usage, with cached input split out and no price for its models', () => {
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
  expect(event!.usage!.first).toEqual({ input: 6228, output: 41, cacheWrite: 0, cacheRead: 12288, costUsd: null });
});

test('usage is stored and read back, and an older database gains the column', () => {
  const dir = mkdtempSync(join(tmpdir(), 'askright-usage-db-'));
  const path = join(dir, 'db.sqlite');
  const old = new DatabaseSync(path);
  old.exec(`create table events (id text primary key, agent text not null, session_id text not null, timestamp text not null,
    repo text, text text not null, follow_ups text not null, outcome text not null, source text, interruptions integer not null default 0)`);
  old.close();

  const store = new Store(path);
  const usage = { first: { input: 1, output: 2, cacheWrite: 3, cacheRead: 4, costUsd: 0.5 }, corrections: { input: 0, output: 0, cacheWrite: 0, cacheRead: 0, costUsd: 0 } };
  store.saveEvent({ id: 'a1b2c3d4e5f6', agent: 'claude-code', sessionId: 's', timestamp: '2026-12-01T10:00:00Z', repo: '/r', text: 'x', followUps: [], outcome: 'accepted', usage }, []);
  store.saveEvent({ id: 'b1b2c3d4e5f6', agent: 'copilot', sessionId: 's', timestamp: '2026-12-01T10:00:00Z', repo: '/r', text: 'y', followUps: [], outcome: 'accepted' }, []);
  const byId = Object.fromEntries(store.listEvents().map((e) => [e.id, e.usage]));
  expect(byId['a1b2c3d4e5f6']).toEqual(usage);
  expect(byId['b1b2c3d4e5f6']).toBeUndefined();
  store.close();
});

test('a newer reader forgets scan checkpoints once, so old logs are read again', () => {
  const dir = mkdtempSync(join(tmpdir(), 'askright-usage-state-'));
  const path = join(dir, 'state.sqlite');
  const before = new DatabaseSync(path);
  before.exec('create table checkpoints (source text primary key, adapter text not null, mtime_ms real not null)');
  before.exec("insert into checkpoints values ('/a.jsonl', 'claude-code', 1)");
  before.close();

  const state = new StateStore(path);
  expect(state.getCheckpoint('/a.jsonl')).toBeNull();
  state.setCheckpoint('/a.jsonl', 'claude-code', 2);
  const again = new StateStore(path);
  expect(again.getCheckpoint('/a.jsonl')).toBe(2);
  expect(READER_VERSION).toBeGreaterThanOrEqual(1);
});

test('report lines show usage, and the likely saving when there is a rewrite', () => {
  const usage = {
    first: { input: 0, output: 32_000, cacheWrite: 0, cacheRead: 0, costUsd: 0.15 },
    corrections: { input: 0, output: 52_000, cacheWrite: 0, cacheRead: 0, costUsd: 0.26 },
  };
  expect(usageLines(usage, false)).toEqual(['Used 84k tokens (~$0.41), 52k (~$0.26) on corrections']);
  expect(usageLines(usage, true)[1]).toBe('With the rewrite: likely ~32k tokens (~$0.15), saving ~52k (62%)');
  const unpriced = { first: { ...usage.first, costUsd: null }, corrections: usage.corrections };
  expect(usageLines(unpriced, false)).toEqual(['Used 84k tokens, 52k on corrections']);
});

test('overview totals add up priced prompts and count unpriced ones', async () => {
  const { usageTotals } = await import('../../src/dashboard/data.js');
  const z = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0, costUsd: 0 };
  const ev = (id: string, usage?: object) => ({ id, agent: 'claude-code' as const, sessionId: 's', timestamp: '2026-12-01T10:00:00Z', repo: null, text: 'x', followUps: [], outcome: 'accepted' as const, findings: [], ...(usage ? { usage } : {}) });
  const t = usageTotals([
    ev('a', { first: { ...z, output: 100, costUsd: 1 }, corrections: { ...z, output: 50, costUsd: 0.5 } }),
    ev('b', { first: { ...z, output: 10, costUsd: null }, corrections: z }),
    ev('c'),
  ] as never);
  expect(t).toEqual({ prompts: 2, tokens: 160, costUsd: 1.5, correctionTokens: 50, correctionCostUsd: 0.5, unpriced: 1 });
  expect(usageTotals([ev('c')] as never)).toBeUndefined();
});
