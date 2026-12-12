import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import type { RawTurn } from '../../src/core/index.js';
import { claudeCode } from '../../src/ingest/claude-code.js';
import { codex } from '../../src/ingest/codex.js';
import { copilot } from '../../src/ingest/copilot.js';
import { buildEvents } from '../../src/ingest/events.js';
import { weaknessScore } from '../../src/report/score.js';
import { Store } from '../../src/store/index.js';

function file(dir: string[], name: string, lines: object[]): string {
  const folder = join(mkdtempSync(join(tmpdir(), 'askright-int-')), ...dir);
  mkdirSync(folder, { recursive: true });
  const path = join(folder, name);
  writeFileSync(path, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  return path;
}

describe('buildEvents', () => {
  const t = (index: number, role: RawTurn['role'], text: string, signal?: 'interrupt'): RawTurn => ({
    agent: 'claude-code',
    sessionId: 's',
    index,
    timestamp: `2026-10-01T10:00:0${index}.000Z`,
    role,
    text,
    cwd: '/w',
    ...(signal ? { signal } : {}),
  });

  test('stops count on the prompt being answered, and a correction right after one is a follow-up', () => {
    const events = buildEvents([
      t(0, 'user', 'Add a cart badge'),
      t(1, 'user', '', 'interrupt'),
      t(2, 'user', 'no, use a signal for the count'),
      t(3, 'assistant', 'Done.'),
      t(4, 'user', '', 'interrupt'),
    ]);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ interruptions: 2, followUps: ['no, use a signal for the count'], outcome: 'retried' });
  });

  test('a stop before any prompt is ignored, and a prompt with no stops has no count', () => {
    const [e] = buildEvents([t(0, 'user', '', 'interrupt'), t(1, 'user', 'Add a cart badge'), t(2, 'assistant', 'Done.')]);
    expect(e).toMatchObject({ outcome: 'accepted' });
    expect(e!.interruptions).toBeUndefined();
  });

  test('each stop adds 2 to the score, like a correction', () => {
    const [e] = buildEvents([t(0, 'user', 'Add a cart badge'), t(1, 'user', '', 'interrupt'), t(2, 'assistant', 'Done.')]);
    // 2 for the stop, 2 for the retried outcome.
    expect(weaknessScore({ ...e!, findings: [] })).toBe(4);
  });
});

const cc = (over: object) => ({ type: 'user', sessionId: 's', timestamp: '2026-10-01T10:00:00.000Z', cwd: '/w', ...over });
const ccText = (text: string) => cc({ message: { role: 'user', content: [{ type: 'text', text }] } });
const reject = cc({
  message: {
    role: 'user',
    content: [{ type: 'tool_result', tool_use_id: 't', is_error: true, content: "The user doesn't want to proceed with this tool use. The tool use was rejected." }],
  },
});

test('Claude Code: Esc and rejected actions are stops; a rejection and its marker count once', () => {
  const path = file(['.claude', 'projects', 'w'], 's.jsonl', [
    ccText('Add a cart badge'),
    reject,
    ccText('[Request interrupted by user for tool use]'),
    ccText('[Request interrupted by user]'),
    cc({ message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'u', content: 'ok' }] } }),
  ]);
  const { turns } = claudeCode.read(path);
  expect(turns.filter((x) => x.signal === 'interrupt')).toHaveLength(2);
  expect(turns.every((x) => x.signal || x.text !== '')).toBe(true);
});

test('Codex: only turn_aborted with reason "interrupted" is a stop', () => {
  const aborted = (reason: string) => ({ timestamp: '2026-10-01T10:00:02.000Z', type: 'event_msg', payload: { type: 'turn_aborted', reason } });
  const path = file(['.codex', 'sessions'], 'rollout-x.jsonl', [
    { timestamp: '2026-10-01T10:00:01.000Z', type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Add a cart badge' }] } },
    aborted('interrupted'),
    aborted('replaced'),
  ]);
  expect(codex.read(path).turns.filter((x) => x.signal === 'interrupt')).toHaveLength(1);
});

test('Copilot: only an abort the developer started is a stop', () => {
  const abort = (reason: string) => ({ type: 'abort', timestamp: '2026-10-01T10:00:02.000Z', data: { reason } });
  const path = file(['sess'], 'events.jsonl', [
    { type: 'user.message', timestamp: '2026-10-01T10:00:01.000Z', data: { content: 'Add a cart badge', source: 'user' } },
    abort('user_initiated'),
    abort('timeout'),
  ]);
  expect(copilot.read(path).turns.filter((x) => x.signal === 'interrupt')).toHaveLength(1);
});

test('the store keeps the count, and adds the column to an older database', () => {
  const dir = mkdtempSync(join(tmpdir(), 'askright-db-'));
  const path = join(dir, 'askright.db');
  // An events table from before the column existed.
  const old = new Store(path);
  old.close();
  const raw = new DatabaseSync(path);
  raw.exec('alter table events drop column interruptions');
  raw.close();

  const store = new Store(path);
  const base = { agent: 'claude-code' as const, sessionId: 's', timestamp: '2026-10-01T10:00:00.000Z', repo: '/w', text: 'x', followUps: [], outcome: 'retried' as const };
  store.saveEvent({ ...base, id: 'a', interruptions: 3 }, []);
  store.saveEvent({ ...base, id: 'b' }, []);
  const byId = Object.fromEntries(store.listEvents().map((e) => [e.id, e.interruptions]));
  expect(byId).toEqual({ a: 3, b: undefined });
  store.close();
});

test('Claude Code: a successful result or a differently worded error that mentions a rejection is not a stop', () => {
  const result = (content: string, isError?: boolean) =>
    cc({ message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content, ...(isError === undefined ? {} : { is_error: isError }) }] } });
  const path = file(['.claude', 'projects', 'w'], 'q.jsonl', [
    ccText('Search for the rejection text'),
    result("src/x.ts: const REJECTED = /The user doesn't want to proceed with this tool use./"),
    result("The user doesn't want to proceed with this tool use.", false),
    result("Error: grep found \"The user doesn't want to proceed with this tool use.\"", true),
  ]);
  expect(claudeCode.read(path).turns.filter((x) => x.signal === 'interrupt')).toHaveLength(0);
});

describe('rewrites are tied to the prompt they were written for', () => {
  const base = { agent: 'claude-code' as const, sessionId: 's', timestamp: '2026-10-01T10:00:00.000Z', repo: '/w', followUps: [], outcome: 'accepted' as const };

  test('none for a deleted or pending prompt; hidden when the prompt under that id changes', () => {
    const store = new Store(':memory:');
    store.saveEvent({ ...base, id: 'a', text: 'fix it' }, []);
    store.saveEvent({ ...base, id: 'b', text: 'fix that' }, []);
    store.saveEvent({ ...base, id: 'p', text: 'still typing', outcome: 'pending' }, []);
    store.deleteEvents(['b']);
    const review = store.saveReview('s', [], new Date(), [
      { promptId: 'a', text: 'Fix the cart total in cart.service.ts.' },
      { promptId: 'b', text: 'deleted' },
      { promptId: 'p', text: 'pending' },
    ]);
    expect(store.rewriteCount(review)).toBe(1);
    expect([...store.rewrites().keys()]).toEqual(['a']);

    // A changed log puts another prompt under the same id: the old rewrite is not shown for it.
    store.saveEvent({ ...base, id: 'a', text: 'add a footer' }, []);
    expect(store.rewrites().size).toBe(0);
    store.close();
  });

  test('opening a database removes rewrites of prompts an older askright deleted', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'askright-rw-')), 'askright.db');
    const store = new Store(path);
    store.saveEvent({ ...base, id: 'a', text: 'fix it' }, []);
    store.saveReview('s', [], new Date(), [{ promptId: 'a', text: 'Fix the cart.' }]);
    store.close();
    // What an older version's delete does: remove the prompt and record the id, but leave the rewrite.
    const raw = new DatabaseSync(path);
    raw.exec("delete from events where id = 'a'; insert into deleted (id, deleted_at) values ('a', 'x');");
    raw.close();
    const reopened = new Store(path);
    const left = new DatabaseSync(path);
    expect((left.prepare('select count(*) as n from rewrites').get() as { n: number }).n).toBe(0);
    left.close();
    reopened.close();
  });
});
