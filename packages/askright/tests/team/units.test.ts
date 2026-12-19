import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as v from 'valibot';
import { expect, test } from 'vitest';
import { enablePluginForTeam, normalizeServerUrl, parseGitHubRemote } from '../../src/team/config.js';
import { pollDeviceToken } from '../../src/team/device.js';
import { removeNames } from '../../src/team/names.js';
import { daySummaries, nextBatch } from '../../src/team/payload.js';
import { SyncRequest } from '../../src/team/protocol.js';
import { Store } from '../../src/store/index.js';
import { tempRepo } from '../helpers/repo.js';

test('GitHub remotes in every common form, other hosts rejected', () => {
  for (const url of [
    'git@github.com:Acme/Web-App.git',
    'https://github.com/acme/web-app',
    'https://github.com/acme/web-app.git',
    'https://token@github.com/acme/web-app.git',
    'ssh://git@github.com/acme/web-app.git',
    'ssh://git@github.com:22/acme/web-app',
  ])
    expect(parseGitHubRemote(url)).toBe('acme/web-app');
  expect(parseGitHubRemote('git@gitlab.com:acme/web-app.git')).toBeNull();
  expect(parseGitHubRemote('')).toBeNull();
});

test('server URLs must be https except on this machine', () => {
  expect(normalizeServerUrl('https://askright.acme.dev/')).toBe('https://askright.acme.dev');
  expect(normalizeServerUrl('http://127.0.0.1:8080')).toBe('http://127.0.0.1:8080');
  expect(() => normalizeServerUrl('http://askright.acme.dev')).toThrow(/https/);
  expect(() => normalizeServerUrl('https://x.dev/?a=1')).toThrow(/query/);
  expect(() => normalizeServerUrl('nope')).toThrow(/not a URL/);
});

test('enablePluginForTeam keeps other settings and is idempotent', () => {
  const repo = tempRepo({ '.claude/settings.json': JSON.stringify({ permissions: { allow: ['Bash(ls)'] }, enabledPlugins: { 'x@y': true } }) });
  expect(enablePluginForTeam(repo)).toBe(true);
  expect(enablePluginForTeam(repo)).toBe(false);
  const s = JSON.parse(readFileSync(join(repo, '.claude/settings.json'), 'utf8'));
  expect(s.permissions).toEqual({ allow: ['Bash(ls)'] });
  expect(s.enabledPlugins).toEqual({ 'x@y': true, 'askright@askright': true });
  expect(s.extraKnownMarketplaces.askright.source).toEqual({ source: 'github', repo: 'santoshyadavdev/askright' });
});

test('names: known people, emails, honorifics and addressed names; not Angular syntax or tools', () => {
  const names = ['Priya Sharma', 'psharma', 'jan.devries@acme.dev'];
  expect(removeNames('Priya Sharma said to ask psharma or PSharma', names)).toBe('[NAME] said to ask [NAME] or [NAME]');
  expect(removeNames('as Priya wrote, see priya-utils', names)).toBe('as [NAME] wrote, see priya-utils');
  expect(removeNames('mail jan.devries@acme.dev or bob@x.io', names)).toBe('mail [NAME] or [NAME]');
  expect(removeNames('ping @psharma and @Priya', names)).toBe('ping @[NAME] and @[NAME]');
  expect(removeNames('Dr. Alice Moore wants it; thanks Jan de Vries; ask Claude to fix it', [])).toBe('[NAME] wants it; thanks [NAME]; ask Claude to fix it');
  const ng = 'use @if and @for in @Component, import from @angular/core, inject(Store)';
  expect(removeNames(ng, ['Store'])).toBe(ng.replace('inject(Store)', 'inject([NAME])'));
  expect(removeNames('nothing personal here', [])).toBe('nothing personal here');
});

const ev = (id: string, ts: string, over: object = {}) => ({ id, agent: 'claude-code' as const, sessionId: 's', timestamp: ts, repo: '/r', text: `text by Priya ${id}`, followUps: [], outcome: 'accepted' as const, ...over });
const warn = { ruleId: 'gen/no-target', severity: 'warn' as const, message: 'm', evidence: 'Priya' };

test('day summaries group by UTC day', () => {
  const store = new Store(':memory:');
  store.saveEvent(ev('a', '2026-12-09T23:30:00.000Z'), [warn]);
  store.saveEvent(ev('b', '2026-12-10T00:30:00.000Z', { agent: 'cursor' }), []);
  store.saveEvent(ev('c', '2026-12-10T10:00:00.000Z', { followUps: ['no'] }), [warn]);
  expect(daySummaries(store.listEvents())).toEqual([
    { day: '2026-12-09', prompts: 1, scoreSum: 1, toImprove: 1, findings: { 'gen/no-target': 1 }, agents: { 'claude-code': 1 } },
    { day: '2026-12-10', prompts: 2, scoreSum: 3, toImprove: 1, findings: { 'gen/no-target': 1 }, agents: { cursor: 1, 'claude-code': 1 } },
  ]);
  store.close();
});

test('day summaries carry token usage totals as numbers; days without usage leave them out', () => {
  const tu = (input: number, output: number) => ({ input, output, cacheWrite: 0, cacheRead: 0 });
  const store = new Store(':memory:');
  store.saveEvent(ev('a', '2026-12-09T10:00:00.000Z'), []);
  store.saveEvent(ev('b', '2026-12-10T10:00:00.000Z', { usage: { first: tu(100, 50), corrections: tu(30, 20) } }), []);
  store.saveEvent(ev('c', '2026-12-10T11:00:00.000Z', { usage: { first: tu(10, 0), corrections: tu(0, 0) } }), []);
  store.saveEvent(ev('d', '2026-12-10T12:00:00.000Z', { agent: 'codex', usage: { first: tu(1000, 0), corrections: tu(5, 0) } }), []);
  const [quiet, busy] = daySummaries(store.listEvents());
  expect(quiet).not.toHaveProperty('tokens');
  expect(busy).toEqual(expect.objectContaining({ usagePrompts: 3, tokens: 1215, correctionTokens: 55 }));
  expect(Object.keys(busy!).some((k) => /cost|price/i.test(k))).toBe(false);

  const batch = nextBatch(store, { repo: 'acme/web', developerId: 'dev-12345678', mode: 'share', names: [] });
  expect(() => v.parse(SyncRequest, batch.request)).not.toThrow();
  expect(batch.request.prompts.find((p) => p.id === 'a')).not.toHaveProperty('usage');
  expect(batch.request.prompts.find((p) => p.id === 'b')!.usage).toEqual({ first: tu(100, 50), corrections: tu(30, 20) });
  // Private mode still sends the day totals: numbers only.
  expect(nextBatch(store, { repo: 'acme/web', developerId: 'dev-12345678', mode: 'private', names: [] }).request.days[1]!.tokens).toBe(1215);
  // Older clients send days without usage; they still validate.
  expect(() => v.parse(SyncRequest, { ...batch.request, days: [{ day: '2026-12-09', prompts: 1, scoreSum: 0, toImprove: 0, findings: {}, agents: {} }] })).not.toThrow();
  store.close();
});

test('batches: share sends only new or changed prompts with names removed, deletions follow, private sends none', () => {
  const store = new Store(':memory:');
  store.saveEvent(ev('a', '2026-12-10T10:00:00.000Z'), [warn]);
  store.saveEvent(ev('b', '2026-12-10T11:00:00.000Z'), []);
  store.saveEvent(ev('p', '2026-12-10T12:00:00.000Z', { outcome: 'pending' }), []);
  store.addSuggestion({ line: 'Use signals.', reason: 'r', source: 'review' });
  const opts = { repo: 'acme/web', developerId: 'dev-12345678', mode: 'share' as const, names: ['Priya'] };

  const first = nextBatch(store, opts);
  expect(() => v.parse(SyncRequest, first.request)).not.toThrow();
  expect(first.request.prompts.map((p) => p.id)).toEqual(['a', 'b']);
  expect(first.request.prompts[0]!.text).toBe('text by [NAME] a');
  expect(first.request.prompts[0]!.findings[0]!.evidence).toBe('[NAME]');
  // Lines without their reasons, which may describe prompts.
  expect(first.request.candidates).toEqual([{ line: 'Use signals.', reason: '' }]);
  expect(first.request.days[0]!.prompts).toBe(2);
  store.recordSynced(first.sent, first.removed);

  expect(nextBatch(store, opts).request.prompts).toEqual([]);
  store.saveEvent(ev('b', '2026-12-10T11:00:00.000Z', { followUps: ['changed'] }), []);
  store.deleteEvents(['a']);
  const second = nextBatch(store, opts);
  expect(second.request.prompts.map((p) => p.id)).toEqual(['b']);
  expect(second.request.deletedPromptIds).toEqual(['a']);
  store.recordSynced(second.sent, second.removed);
  expect([...store.syncedHashes().keys()]).toEqual(['b']);

  // A deletion is sent again until a sync completes, even if this database never recorded sending the prompt.
  store.deleteEvents(['sent-but-unrecorded']);
  expect(nextBatch(store, opts).request.deletedPromptIds).toEqual(['a', 'sent-but-unrecorded']);
  store.setMeta('last_sync_at', new Date(Date.now() + 1000).toISOString());
  expect(nextBatch(store, opts).request.deletedPromptIds).toEqual([]);

  // Texts over the server's limit are shortened, not left to fail the whole request.
  store.saveEvent(ev('long', '2026-12-10T13:00:00.000Z', { text: 'x'.repeat(25_000) }), []);
  const long = nextBatch(store, opts);
  expect(() => v.parse(SyncRequest, long.request)).not.toThrow();
  expect(long.request.prompts.find((p) => p.id === 'long')!.text).toHaveLength(20_000);

  // Prompts the server declined earlier in this sync are left out, so the next batch moves on.
  expect(nextBatch(store, { ...opts, skip: new Set(['long']) }).request.prompts.map((p) => p.id)).not.toContain('long');

  const priv = nextBatch(store, { ...opts, mode: 'private' });
  expect(priv.request.prompts).toEqual([]);
  expect(priv.request.deletedPromptIds).toEqual(['b']);
  // Private mode sends summaries only: no AGENTS.md lines either.
  expect(priv.request.candidates).toEqual([]);
  store.close();
});

test('device flow: pending, slow_down, then a token with expiry; denial and expiry errors', async () => {
  const replies = [{ error: 'authorization_pending' }, { error: 'slow_down', interval: 10 }, { access_token: 'gho_x', refresh_token: 'ghr_y', expires_in: 28800 }];
  const waits: number[] = [];
  const fetchImpl = (async () => new Response(JSON.stringify(replies.shift()))) as typeof fetch;
  const code = { device_code: 'd', user_code: 'ABCD-1234', verification_uri: 'https://github.com/login/device', expires_in: 900, interval: 5 };
  const t = await pollDeviceToken(fetchImpl, 'cid', code, async (ms) => void waits.push(ms), () => 0);
  expect(t).toEqual({ accessToken: 'gho_x', refreshToken: 'ghr_y', expiresAt: new Date(28_800_000).toISOString() });
  expect(waits).toEqual([5000, 5000, 15000]);
  const once = (body: object) => (async () => new Response(JSON.stringify(body))) as typeof fetch;
  await expect(pollDeviceToken(once({ error: 'access_denied' }), 'c', code, async () => {}, () => 0)).rejects.toThrow(/cancelled/);
  await expect(pollDeviceToken(once({ error: 'expired_token' }), 'c', code, async () => {}, () => 0)).rejects.toThrow(/expired/);
});

test('batches: deletions and prompt text are split over requests; only what a request carries is acknowledged', () => {
  const store = new Store(':memory:');
  const opts = { repo: 'acme/web', developerId: 'dev-12345678', mode: 'share' as const, names: [] };
  store.recordSynced(Array.from({ length: 100_001 }, (_, i) => ({ id: `gone${i}`, hash: 'h' })), []);
  const first = nextBatch(store, opts);
  expect(first.request.deletedPromptIds).toHaveLength(100_000);
  expect(first.removed).toEqual(first.request.deletedPromptIds);
  expect(first.more).toBe(true);
  store.recordSynced([], first.removed);
  const second = nextBatch(store, opts);
  expect(second.request.deletedPromptIds).toEqual(['gone100000']);
  expect(second.more).toBe(false);
  store.recordSynced([], second.removed);

  // About 4 MB of prompt text: more than one request may carry under the server's 5 MB limit.
  for (let i = 0; i < 200; i++) store.saveEvent(ev(`big${String(i).padStart(3, '0')}`, '2026-12-10T10:00:00.000Z', { text: 'x'.repeat(20_000) }), []);
  const big = nextBatch(store, opts);
  expect(big.more).toBe(true);
  expect(big.request.prompts.length).toBeGreaterThan(100);
  expect(big.request.prompts.length).toBeLessThan(200);
  expect(Buffer.byteLength(JSON.stringify(big.request))).toBeLessThan(5 * 1024 * 1024);
  store.recordSynced(big.sent, big.removed);
  expect(nextBatch(store, opts).request.prompts).toHaveLength(200 - big.request.prompts.length);
  store.close();
});

test('an event with an invalid timestamp is left out of the batch instead of failing every sync', () => {
  const store = new Store(':memory:');
  store.saveEvent(ev('good', '2026-12-10T10:00:00.000Z'), []);
  store.saveEvent(ev('bad', 'not a date'), []);
  for (const mode of ['share', 'private'] as const) {
    const batch = nextBatch(store, { repo: 'acme/web', developerId: 'dev-12345678', mode, names: [] });
    expect(() => v.parse(SyncRequest, batch.request)).not.toThrow();
    expect(batch.request.days.map((d) => d.prompts)).toEqual([1]);
    expect(batch.request.prompts.map((p) => p.id)).toEqual(mode === 'share' ? ['good'] : []);
  }
});
