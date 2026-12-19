import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, test } from 'vitest';
import type { Finding, PromptEvent } from '../../src/core/index.js';
import { Store } from '../../src/store/index.js';

const ev = (id: string, over: Partial<PromptEvent> = {}): PromptEvent => ({
  id,
  agent: 'claude-code',
  sessionId: 's1',
  timestamp: '2026-10-03T08:00:00.000Z',
  repo: '/work/app',
  text: `prompt ${id}`,
  followUps: [],
  outcome: 'accepted',
  ...over,
});
const finding: Finding = { ruleId: 'gen/vague-request', severity: 'warn', message: 'm', evidence: 'fix it' };

test('creates the parent folder for a file database', () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'ngc-store-')), 'nested');
  const store = new Store(join(dir, 'askright.db'));
  store.close();
  expect(existsSync(join(dir, 'askright.db'))).toBe(true);
});

test('saves events with findings and replaces findings on re-save', () => {
  const store = new Store(':memory:');
  store.saveEvent(ev('a', { followUps: ['no'], outcome: 'retried' }), [finding, { ...finding, ruleId: 'gen/no-target' }]);
  store.saveEvent(ev('a', { followUps: ['no'], outcome: 'retried' }), [finding]);
  const [stored] = store.listEvents();
  expect(stored).toMatchObject({ id: 'a', followUps: ['no'], outcome: 'retried' });
  expect(stored?.findings).toEqual([finding]);
});

test('filters by agent and since, newest first', () => {
  const store = new Store(':memory:');
  store.saveEvent(ev('old', { timestamp: '2026-09-01T00:00:00.000Z' }), []);
  store.saveEvent(ev('new', { timestamp: '2026-10-02T00:00:00.000Z' }), []);
  store.saveEvent(ev('other', { agent: 'cursor' }), []);
  expect(store.listEvents().map((e) => e.id)).toEqual(['other', 'new', 'old']);
  expect(store.listEvents({ agent: 'cursor' }).map((e) => e.id)).toEqual(['other']);
  expect(store.listEvents({ since: '2026-10-01T00:00:00.000Z' }).map((e) => e.id)).toEqual(['other', 'new']);
});

test('a file database uses WAL and secure delete', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'ngc-store-')), 'askright.db');
  const store = new Store(file);
  const db = (store as unknown as { db: DatabaseSync }).db;
  expect(db.prepare('pragma journal_mode').get()).toEqual({ journal_mode: 'wal' });
  expect(db.prepare('pragma secure_delete').get()).toEqual({ secure_delete: 1 });
  store.close();
});

test('deleted prompts and their findings are removed and never stored again', () => {
  const store = new Store(':memory:');
  store.replaceSource('/a.jsonl', [
    { event: ev('a1'), findings: [finding] },
    { event: ev('a2'), findings: [] },
  ]);
  expect(store.deleteEvents(['a1', 'missing'])).toBe(1);
  expect(store.listEvents().map((e) => e.id)).toEqual(['a2']);
  const db = (store as unknown as { db: DatabaseSync }).db;
  expect(db.prepare('select count(*) as n from findings').get()).toEqual({ n: 0 });

  store.replaceSource('/a.jsonl', [
    { event: ev('a1'), findings: [finding] },
    { event: ev('a2'), findings: [] },
  ]);
  store.saveEvent(ev('a1'), []);
  store.saveEvent(ev('missing'), []);
  expect(store.listEvents().map((e) => e.id)).toEqual(['a2']);
  expect(store.countDeleted()).toBe(2);
});

test('deleteAll removes every prompt and returns the count', () => {
  const store = new Store(':memory:');
  store.saveEvent(ev('a'), []);
  store.saveEvent(ev('b'), []);
  expect(store.deleteAll()).toBe(2);
  expect(store.countEvents()).toBe(0);
  store.saveEvent(ev('a'), []);
  expect(store.countEvents()).toBe(0);
});

test('clear removes prompts but keeps the deleted list', () => {
  const store = new Store(':memory:');
  store.saveEvent(ev('a'), [finding]);
  store.saveEvent(ev('b'), []);
  store.deleteEvents(['b']);
  store.clear();
  expect(store.listEvents()).toEqual([]);
  store.saveEvent(ev('a'), []);
  store.saveEvent(ev('b'), []);
  expect(store.listEvents().map((e) => e.id)).toEqual(['a']);
});

test('resolveId finds ids by prefix', () => {
  const store = new Store(':memory:');
  store.saveEvent(ev('abc123'), []);
  store.saveEvent(ev('abc456'), []);
  expect(store.resolveId('abc')).toEqual(['abc123', 'abc456']);
  expect(store.resolveId('abc1')).toEqual(['abc123']);
  expect(store.resolveId('zzz')).toEqual([]);
  expect(store.resolveId('ab%')).toEqual([]);
});

test('replaceSource swaps all events and findings of one source', () => {
  const store = new Store(':memory:');
  store.replaceSource('/a.jsonl', [
    { event: ev('a1'), findings: [finding] },
    { event: ev('a2'), findings: [finding] },
  ]);
  store.replaceSource('/b.jsonl', [{ event: ev('b1'), findings: [] }]);
  store.saveEvent(ev('loose'), []);

  store.replaceSource('/a.jsonl', [{ event: ev('a1', { text: 'edited' }), findings: [] }]);

  const events = store.listEvents();
  expect(events.map((e) => e.id).sort()).toEqual(['a1', 'b1', 'loose']);
  expect(events.find((e) => e.id === 'a1')).toMatchObject({ text: 'edited', findings: [] });
});

test('waits for a busy database instead of failing immediately', () => {
  const store = new Store(':memory:');
  const db = (store as unknown as { db: DatabaseSync }).db;
  expect(db.prepare('pragma busy_timeout').get()).toEqual({ timeout: 5000 });
});

test('write transactions take the write lock up front with begin immediate', () => {
  const store = new Store(':memory:');
  const db = (store as unknown as { db: DatabaseSync }).db;
  const statements: string[] = [];
  const exec = db.exec.bind(db);
  db.exec = (sql: string) => (statements.push(sql), exec(sql));
  store.replaceSource('/logs/a.jsonl', [{ event: ev('a'), findings: [] }]);
  store.saveEvent(ev('b'), []);
  expect(statements.filter((s) => s.startsWith('begin'))).toEqual(['begin immediate', 'begin immediate']);
});

test('countEvents counts in SQL with the same filters as listEvents', () => {
  const store = new Store(':memory:');
  store.saveEvent(ev('a'), []);
  store.saveEvent(ev('b', { agent: 'cursor' }), []);
  store.saveEvent(ev('c', { agent: 'cursor', timestamp: '2026-09-01T00:00:00.000Z' }), []);
  expect(store.countEvents()).toBe(3);
  expect(store.countEvents({ agent: 'cursor' })).toBe(2);
  expect(store.countEvents({ agent: 'cursor', since: '2026-10-01T00:00:00.000Z' })).toBe(1);
  expect(store.countEvents({ agent: 'copilot' })).toBe(0);
});

test('importSince round-trips and can be cleared', () => {
  const store = new Store(':memory:');
  expect(store.importSince()).toBeNull();
  store.setImportSince('2026-12-10T00:00:00.000Z');
  store.setImportSince('2026-12-11T00:00:00.000Z');
  expect(store.importSince()).toBe('2026-12-11T00:00:00.000Z');
  store.setImportSince(null);
  expect(store.importSince()).toBeNull();
});

test('full-text search over prompts and follow-ups, kept in sync on update and delete', () => {
  const store = new Store(':memory:');
  store.saveEvent(ev('a', { text: 'fix the router guard' }), []);
  store.saveEvent(ev('b', { text: 'explain forms', followUps: ['no, use the router instead'] }), []);
  store.saveEvent(ev('c', { text: 'unrelated' }), []);
  const ids = (q: string) => store.listEvents({ q }).map((e) => e.id).sort();
  expect(ids('router')).toEqual(['a', 'b']);
  expect(ids('rout')).toEqual(['a', 'b']);
  expect(ids('fix rout')).toEqual(['a']);
  expect(ids('"*(:')).toEqual(['a', 'b', 'c']);
  store.saveEvent(ev('a', { text: 'now about pipes' }), []);
  expect(ids('router')).toEqual(['b']);
  store.deleteEvents(['b']);
  expect(ids('router')).toEqual([]);
  expect(store.countEvents({ q: 'pipes' })).toBe(1);
});

test('the search index has FTS5 secure-delete on', () => {
  const store = new Store(':memory:');
  const db = (store as unknown as { db: DatabaseSync }).db;
  expect(db.prepare("select v from events_fts_config where k = 'secure-delete'").get()).toEqual({ v: 1 });
  store.close();
});

test('opening a database from before search existed indexes the prompts it already holds', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'ngc-store-')), 'askright.db');
  const store = new Store(file);
  store.saveEvent(ev('old1', { text: 'migrate the router' }), []);
  store.close();
  // Simulate the older schema: no search index or triggers.
  const raw = new DatabaseSync(file);
  raw.exec('drop trigger events_fts_insert; drop trigger events_fts_delete; drop trigger events_fts_update; drop table events_fts;');
  raw.close();

  const reopened = new Store(file);
  expect(reopened.listEvents({ q: 'router' }).map((e) => e.id)).toEqual(['old1']);
  reopened.deleteEvents(['old1']);
  expect(reopened.listEvents({ q: 'router' })).toEqual([]);
  reopened.close();
});

test('suggestions: same wording ignoring markers, spacing and case is one suggestion; decisions report if they applied', () => {
  const store = new Store(':memory:');
  const id = store.addSuggestion({ line: '- Use  inject() ', reason: 'r', source: 'review' })!;
  expect(store.getSuggestion(id)!.line).toBe('Use inject()');
  expect(store.decideSuggestion(id, 'rejected')).toBe(true);
  expect(store.addSuggestion({ line: '* use INJECT()', reason: 'r', source: 'review' })).toBeNull();
  expect(store.decideSuggestion(id, 'approved')).toBe(false);
  expect(store.decideSuggestion(999, 'rejected')).toBe(false);
});

test('deleting prompts removes review content that may quote them', () => {
  const store = new Store(':memory:');
  store.saveEvent(ev('a'), []);
  store.saveEvent(ev('b'), []);
  const first = store.saveReview('old', [{ text: 'old hint', promptIds: [] }]);
  store.saveReview('s', [
    { text: 'about a', promptIds: ['a'] },
    { text: 'general', promptIds: [] },
  ]);
  store.addSuggestion({ line: 'Pending', reason: 'r', source: 'review' });
  const rejected = store.addSuggestion({ line: 'Rejected', reason: 'r', source: 'review' })!;
  store.decideSuggestion(rejected, 'rejected');
  expect(store.latestHints(10, first).map((h) => h.text)).toEqual(['old hint']);

  store.deleteEvents(['a']);
  expect(store.latestHints().map((h) => h.text)).toEqual(['general']);

  store.deleteAll();
  expect(store.latestReview()).toBeNull();
  expect(store.latestHints()).toEqual([]);
  expect(store.listSuggestions().map((s) => s.line)).toEqual(['Rejected']);
});

test('opening an older database drops findings and undecided suggestions of the removed ng/* rules', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'askright-ng-')), 'db.sqlite');
  const old = new Store(file);
  old.saveEvent(ev('a'), [
    { ruleId: 'ng/control-flow', severity: 'warn', message: 'm', evidence: '*ngIf' },
    { ruleId: 'gen/vague-request', severity: 'warn', message: 'm', evidence: 'fix' },
  ]);
  const pending = old.addSuggestion({ line: 'Use @if.', reason: 'r', source: 'rule', ruleId: 'ng/control-flow' })!;
  const decided = old.addSuggestion({ line: 'Use inject().', reason: 'r', source: 'rule', ruleId: 'ng/inject-fn' })!;
  old.decideSuggestion(decided, 'approved');
  const revWithNg = old.changeRevision();
  old.close();

  const before = new Store(file);
  const rev = before.changeRevision();
  // Removing the findings bumps the revision, so team sync sends the prompts again.
  expect(rev).toBeGreaterThan(revWithNg);
  before.close();
  // That first reopen already cleaned up; a reopen with nothing to remove leaves the revision alone.
  const store = new Store(file);
  expect(store.changeRevision()).toBe(rev);
  expect(store.listEvents()[0]?.findings.map((f) => f.ruleId)).toEqual(['gen/vague-request']);
  expect(store.getSuggestion(pending)).toBeNull();
  expect(store.getSuggestion(decided)?.status).toBe('approved');
  store.close();
});
