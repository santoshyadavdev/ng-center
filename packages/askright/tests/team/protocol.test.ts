import * as v from 'valibot';
import { expect, test } from 'vitest';
import { check, IsoTimestamp, RepoSlug, SyncRequest } from '../../src/team/protocol.js';

// The strings zod's `datetime({ offset: true })` accepted before the move to valibot. Clients and servers of either
// version must agree, or a newer CLI could send prompts an older server rejects (or the reverse).
test.each([
  ['2026-12-17T10:00:00Z', true],
  ['2026-12-17T10:00:00.123Z', true],
  ['2026-12-17T10:00:00.123456789Z', true],
  ['2026-12-17T10:00Z', true],
  ['2026-12-17T10:00:00+05:30', true],
  ['2026-12-17T10:00:00+0530', true],
  ['2024-02-29T10:00:00Z', true],
  ['2026-12-17T10:00:00+05', false],
  ['2026-12-17 10:00:00Z', false],
  ['2026-12-17T10:00:00,5Z', false],
  ['2026-12-17T10:00:00', false],
  ['2026-02-30T10:00:00Z', false],
  ['2025-02-29T10:00:00Z', false],
  ['2026-13-01T00:00:00Z', false],
  ['2026-12-17T24:00:00Z', false],
  ['2026-12-17t10:00:00z', false],
  ['2026-12-17T10:00:60Z', false],
  ['2026-12-17', false],
])('IsoTimestamp %s → %s, as before', (input, ok) => {
  expect(v.is(IsoTimestamp, input)).toBe(ok);
});

const request = { repo: 'acme/shop', developerId: 'dev-12345678', mode: 'share', days: [], prompts: [], deletedPromptIds: [], candidates: [] };

test('check fills defaults, drops unknown keys and reports dotted paths', () => {
  const ok = check(SyncRequest, { ...request, extra: 1 });
  expect(ok).toEqual({ ok: true, value: { ...request, deleteAll: false } });

  const bad = check(SyncRequest, { ...request, days: [{ day: '2026-12-17', prompts: -1, scoreSum: 0, toImprove: 0, findings: {}, agents: {} }], candidates: [{ line: 'a\nb', reason: '' }] });
  expect(bad.ok).toBe(false);
  if (bad.ok) return;
  expect(bad.issues.map((i) => i.path)).toEqual(['days.0.prompts', 'candidates.0.line']);
  expect(bad.issues[1]!.message).toBe('must be a single line');

  const root = check(RepoSlug, 42);
  expect(!root.ok && root.issues[0]!.path).toBe('');
});

test('finding and agent counts must be an object, not an array', () => {
  const day = { day: '2026-12-17', prompts: 1, scoreSum: 0, toImprove: 0, findings: {}, agents: { codex: 1 } };
  expect(check(SyncRequest, { ...request, days: [day] }).ok).toBe(true);
  const bad = check(SyncRequest, { ...request, days: [{ ...day, findings: [] }] });
  expect(!bad.ok && bad.issues.map((i) => i.path)).toEqual(['days.0.findings']);
});
