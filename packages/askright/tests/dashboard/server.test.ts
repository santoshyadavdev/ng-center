import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { main } from '../../src/cli/main.js';
import { repoDbPath } from '../../src/config/paths.js';
import { createDashboardServer } from '../../src/dashboard/server.js';
import { StateStore, Store } from '../../src/store/index.js';
import { tempRepo } from '../helpers/repo.js';

let repo: string;
let server: Server;
let base: string;
let statePath: string;
const TOKEN = 'test-token';
const NOW = new Date('2026-12-10T12:00:00.000Z');

const api = (path: string, init: RequestInit = {}) =>
  fetch(`${base}${path}`, { ...init, headers: { 'x-askright-token': TOKEN, ...(init.headers ?? {}) } });

beforeEach(async () => {
  const root = mkdtempSync(join(tmpdir(), 'ngc-dash-'));
  statePath = join(root, 'state.db');
  repo = tempRepo({ 'package.json': '{}' });
  main(['init', '--no-history'], () => {}, { ASKRIGHT_HOME: root }, repo);
  const store = new Store(repoDbPath(repo));
  store.setImportSince(null);
  const ev = (id: string, text: string, timestamp: string, findings: number) => {
    store.saveEvent(
      { id, agent: 'claude-code', sessionId: 's', timestamp, repo, text, followUps: [], outcome: 'accepted' },
      Array.from({ length: findings }, (_, i) => ({ ruleId: i ? 'gen/no-target' : 'gen/vague-request', severity: 'warn' as const, message: 'm', evidence: 'e' })),
    );
  };
  ev('aaaaaaaa11111111', 'fix the router guards', '2026-12-10T10:00:00.000Z', 1);
  ev('bbbbbbbb22222222', 'explain the forms setup in detail please', '2026-12-09T10:00:00.000Z', 0);
  ev('cccccccc33333333', 'fix the router again', '2026-12-08T10:00:00.000Z', 2);
  store.close();
  const state = new StateStore(statePath);
  state.setReposForSource('/logs/a.jsonl', [repo, '/elsewhere/not-set-up']);
  state.close();

  const staticDir = mkdtempSync(join(tmpdir(), 'ngc-static-'));
  writeFileSync(join(staticDir, 'index.html'), '<html>app</html>');
  mkdirSync(join(staticDir, 'assets'));
  writeFileSync(join(staticDir, 'assets', 'main.js'), 'console.log(1)');
  ({ server } = createDashboardServer({ repo, statePath, staticDir, token: TOKEN, now: () => NOW }));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const address = server.address();
  base = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
});

afterEach(() => new Promise<void>((r) => server.close(() => r())));

test('config.json never hands out the token; the API refuses requests without it', async () => {
  expect(await (await fetch(`${base}/config.json`)).json()).toEqual({ mode: 'local', apiBase: '' });
  expect((await fetch(`${base}/api/overview`)).status).toBe(401);
  expect((await fetch(`${base}/api/overview`, { headers: { 'x-askright-token': 'wrong-token' } })).status).toBe(401);
});

test('a foreign Host header is refused (DNS rebinding)', async () => {
  const { request } = await import('node:http');
  const status = await new Promise<number>((resolve) => {
    const req = request(`${base}/config.json`, { headers: { host: 'evil.example:80' } }, (res) => resolve(res.statusCode ?? 0));
    req.end();
  });
  expect(status).toBe(403);
});

test('overview, prompts with search, sort, filters and paging', async () => {
  expect(await (await api('/api/overview')).json()).toMatchObject({ repo, prompts: 3, toImprove: 2 });
  const page = await (await api('/api/prompts?sort=score&limit=2')).json();
  expect(page.total).toBe(3);
  expect(page.items.map((p: { shortId: string }) => p.shortId)).toEqual(['cccccccc', 'aaaaaaaa']);
  const toImprove = await (await api('/api/prompts?improve=1&sort=score')).json();
  expect(toImprove.total).toBe(2);
  expect(toImprove.items.map((p: { score: number }) => p.score > 0)).toEqual([true, true]);
  expect((await api('/api/prompts?improve=yes')).status).toBe(400);
  const found = await (await api('/api/prompts?q=rout')).json();
  expect(found.items.map((p: { text: string }) => p.text)).toEqual(['fix the router guards', 'fix the router again']);
  const recent = await (await api('/api/prompts?since=36h')).json();
  expect(recent.total).toBe(2);
  expect((await api('/api/prompts?agent=vim')).status).toBe(400);
  expect((await api('/api/prompts?since=yesterday')).status).toBe(400);
  expect((await api('/api/prompts?q=%22%3A*(')).status).toBe(200);
});

test('scores, mistakes, digest and repos', async () => {
  const scores = await (await api('/api/scores?bucket=day&since=3d')).json();
  expect(scores.points.at(-1)).toEqual({ start: '2026-12-10T00:00:00.000Z', prompts: 1, averageScore: 1 });
  const m = await (await api('/api/mistakes')).json();
  expect(m.items[0]).toMatchObject({ ruleId: 'gen/vague-request', count: 2 });
  const d = await (await api('/api/digest')).json();
  expect(d).toMatchObject({ prompts: 1, previous: { prompts: 1 }, trend: 'worse' });
  const repos = await (await api('/api/repos')).json();
  expect(repos.items).toEqual([
    { repo: '/elsewhere/not-set-up', current: false, initialized: false, prompts: 0, averageScore: 0 },
    { repo, current: true, initialized: true, prompts: 3, averageScore: 1 },
  ]);
});

test('deleting one prompt by short id, then all', async () => {
  expect(await (await api('/api/prompts/aaaaaaaa', { method: 'DELETE' })).json()).toEqual({ deleted: 1 });
  expect((await api('/api/prompts/aaaaaaaa', { method: 'DELETE' })).status).toBe(404);
  expect((await api('/api/prompts', { method: 'DELETE' })).status).toBe(400);
  expect(await (await api('/api/prompts?all=1', { method: 'DELETE' })).json()).toEqual({ deleted: 2 });
  expect(await (await api('/api/overview')).json()).toMatchObject({ prompts: 0, deleted: 3 });
});

test('static files with SPA fallback, and no path traversal', async () => {
  expect(await (await fetch(`${base}/assets/main.js`)).text()).toBe('console.log(1)');
  expect(await (await fetch(`${base}/history`)).text()).toBe('<html>app</html>');
  const traversal = await fetch(`${base}/..%2f..%2fetc%2fpasswd`);
  expect([403, 200]).toContain(traversal.status);
  expect(await traversal.text()).not.toContain('root:');
  expect((await fetch(`${base}/index.html`, { method: 'POST' })).status).toBe(405);
});

test('unknown API routes are 404 JSON', async () => {
  const res = await api('/api/nope');
  expect(res.status).toBe(404);
  expect(await res.json()).toEqual({ error: 'Not found' });
});

test('suggestions: list, approve writes AGENTS.md, reject, conflicts; latest review', async () => {
  const { readFileSync } = await import('node:fs');
  const store = new Store(repoDbPath(repo));
  store.addSuggestion({ line: 'Use signals for state.', reason: 'r', source: 'review' });
  store.addSuggestion({ line: 'Never use NgModules.', reason: 'r', source: 'review' });
  store.saveReview('You are vague.', [{ text: 'Name files.', promptIds: ['aaaaaaaa11111111'] }]);
  store.close();

  expect(await (await api('/api/review')).json()).toEqual({
    latest: { createdAt: expect.any(String), summary: 'You are vague.', hints: [{ text: 'Name files.', promptIds: ['aaaaaaaa11111111'] }] },
  });
  const list = await (await api('/api/suggestions')).json();
  expect(list.items.map((s: { line: string; status: string }) => [s.line, s.status])).toEqual([
    ['Never use NgModules.', 'pending'],
    ['Use signals for state.', 'pending'],
  ]);
  expect(await (await api('/api/suggestions/1/approve', { method: 'POST' })).json()).toEqual({ status: 'approved' });
  expect(readFileSync(join(repo, 'AGENTS.md'), 'utf8')).toContain('- Use signals for state.');
  expect((await api('/api/suggestions/1/reject', { method: 'POST' })).status).toBe(409);
  expect(await (await api('/api/suggestions/2/reject', { method: 'POST' })).json()).toEqual({ status: 'rejected' });
  expect((await api('/api/suggestions/99/approve', { method: 'POST' })).status).toBe(404);
  expect((await api('/api/suggestions/1/approve')).status).toBe(404);
  const d = await (await api('/api/digest')).json();
  expect(d.hints).toEqual([{ text: 'Name files.', createdAt: expect.any(String) }]);
});

test('digest rejects a window whose previous period is out of range', async () => {
  const r = await api('/api/digest?since=80000000d');
  expect(r.status).toBe(400);
  expect((await r.json()).error).toMatch(/too far back/);
});

test('prompts carry their rewrite from the latest review', async () => {
  const store = new Store(repoDbPath(repo));
  store.saveReview('s', [], NOW, [{ promptId: 'aaaaaaaa11111111', text: 'Fix the redirect loop in src/app/auth.guard.ts.' }]);
  store.close();
  const page = await (await api('/api/prompts?sort=score')).json();
  const byId = Object.fromEntries(page.items.map((p: { shortId: string; rewrite?: string }) => [p.shortId, p.rewrite]));
  expect(byId).toEqual({ aaaaaaaa: 'Fix the redirect loop in src/app/auth.guard.ts.', bbbbbbbb: undefined, cccccccc: undefined });
});
