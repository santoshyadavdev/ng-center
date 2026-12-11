import { expect, test } from 'vitest';
import { bucketStart, digest, mistakes, overview, scoreSeries, toApiPrompt } from '../../src/dashboard/data.js';
import type { StoredEvent } from '../../src/store/index.js';

const warn = (ruleId: string, evidence = 'x') => ({ ruleId, severity: 'warn' as const, message: 'm', evidence });
const ev = (id: string, timestamp: string, findings: StoredEvent['findings'] = [], over: Partial<StoredEvent> = {}): StoredEvent => ({
  id: id.padEnd(16, '0'),
  agent: 'claude-code',
  sessionId: 's',
  timestamp,
  repo: '/r',
  text: `prompt ${id}`,
  followUps: [],
  outcome: 'accepted',
  findings,
  ...over,
});

test('toApiPrompt adds short id, score and rule guidance', () => {
  const p = toApiPrompt(ev('abcdef12', '2026-12-01T00:00:00.000Z', [warn('gen/vague-request')], { outcome: 'retried', followUps: ['no'] }));
  expect(p.shortId).toBe('abcdef12');
  expect(p.score).toBe(5);
  expect(p.findings[0]!.guidance).toMatch(/\w/);
});

test('overview totals, average, last prompt and agents', () => {
  const o = overview('/r', [ev('a', '2026-12-01T00:00:00.000Z', [warn('gen/no-target')]), ev('b', '2026-12-02T00:00:00.000Z', [], { agent: 'cursor' })], 3);
  expect(o).toEqual({ repo: '/r', prompts: 2, deleted: 3, toImprove: 1, averageScore: 0.5, lastPromptAt: '2026-12-02T00:00:00.000Z', byAgent: { 'claude-code': 1, cursor: 1 } });
  expect(overview('/r', [], 0)).toMatchObject({ prompts: 0, averageScore: 0, lastPromptAt: null });
});

test('weeks start on Monday (UTC)', () => {
  expect(bucketStart(new Date('2026-12-10T15:00:00Z'), 'week').toISOString()).toBe('2026-12-07T00:00:00.000Z');
  expect(bucketStart(new Date('2026-12-07T00:00:00Z'), 'week').toISOString()).toBe('2026-12-07T00:00:00.000Z');
  expect(bucketStart(new Date('2026-12-13T23:00:00Z'), 'week').toISOString()).toBe('2026-12-07T00:00:00.000Z');
  expect(bucketStart(new Date('2026-12-10T15:00:00Z'), 'day').toISOString()).toBe('2026-12-10T00:00:00.000Z');
});

test('scoreSeries fills empty days, oldest first', () => {
  const s = scoreSeries(
    [ev('a', '2026-12-08T10:00:00.000Z', [warn('x'), warn('y')]), ev('b', '2026-12-10T10:00:00.000Z')],
    'day',
    new Date('2026-12-08T05:00:00Z'),
    new Date('2026-12-10T12:00:00Z'),
  );
  expect(s.points).toEqual([
    { start: '2026-12-08T00:00:00.000Z', prompts: 1, averageScore: 2 },
    { start: '2026-12-09T00:00:00.000Z', prompts: 0, averageScore: 0 },
    { start: '2026-12-10T00:00:00.000Z', prompts: 1, averageScore: 0 },
  ]);
});

test('mistakes are ranked by count with an example', () => {
  const m = mistakes([ev('a', 't', [warn('gen/no-target', 'e1'), warn('gen/vague-request')]), ev('b', 't', [warn('gen/no-target', 'e2')])]);
  expect(m.items.map((i) => [i.ruleId, i.count, i.example])).toEqual([
    ['gen/no-target', 2, 'e1'],
    ['gen/vague-request', 1, 'x'],
  ]);
});

test('digest compares with the previous window of the same length', () => {
  const now = new Date('2026-12-10T12:00:00Z');
  const from = new Date('2026-12-09T12:00:00Z');
  const events = [
    ev('old', '2026-12-09T00:00:00.000Z', [warn('a'), warn('b')]),
    ev('new', '2026-12-10T00:00:00.000Z', [warn('a')]),
    ev('ancient', '2026-11-01T00:00:00.000Z', [warn('a'), warn('b'), warn('c')]),
  ];
  const d = digest(events, from, now, { pendingSuggestions: 2 });
  expect(d).toMatchObject({ prompts: 1, averageScore: 1, previous: { prompts: 1, averageScore: 2 }, trend: 'better', pendingSuggestions: 2, hints: [] });
  expect(d.topMistakes.map((m) => m.ruleId)).toEqual(['a']);
  expect(digest([], from, now).trend).toBe('no-data');
});
