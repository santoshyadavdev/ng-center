import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { GitHubError } from '../src/github.js';
import { CLI, day, prompt, startApp, syncBody } from './helpers/harness.js';
import { testDb } from './helpers/pglite.js';

const DEV_A = 'dev-aaaa-0001';
const DEV_B = 'dev-bbbb-0002';
const NOW = new Date('2026-12-10T12:00:00Z'); // a Thursday

let db: Awaited<ReturnType<typeof testDb>>;
let app: Awaited<ReturnType<typeof startApp>>;
const allReplies: Array<{ path: string; text: string }> = [];

const get = (path: string) => app.request('GET', path, { token: 'tok-alice' });
const sync = (token: string, body: Record<string, unknown>) => app.request('POST', '/api/v1/sync', { token, headers: CLI, body: syncBody(body) });

const vague = { ruleId: 'vague', severity: 'warn', message: 'Too vague', evidence: 'fix it' };

async function seed() {
  await sync('tok-alice', {
    developerId: DEV_A,
    days: [
      day('2026-12-10', { prompts: 2, scoreSum: 4, toImprove: 1, findings: { vague: 2 }, agents: { 'claude-code': 2 } }),
      day('2026-12-09', { prompts: 2, scoreSum: 2, toImprove: 1, findings: { vague: 1, 'no-context': 1 }, agents: { copilot: 2 } }),
      day('2026-11-30', { prompts: 1, scoreSum: 3, toImprove: 1, findings: { big: 1 }, agents: { 'claude-code': 1 } }),
    ],
    prompts: [
      prompt('p1aaaaaaaaaa', { timestamp: '2026-12-10T09:30:00.000Z', score: 3, text: 'Fix the signal input bug', followUps: ['also add routing tests'], findings: [vague] }),
      prompt('p2bbbbbbbbbb', { timestamp: '2026-12-09T08:00:00.000Z', agent: 'copilot', text: 'Add a component' }),
    ],
    candidates: [{ line: 'Use OnPush', reason: 'from review' }],
  });
  await sync('tok-bob', {
    developerId: DEV_B,
    days: [
      day('2026-12-10', { prompts: 1, scoreSum: 0, toImprove: 0, findings: {}, agents: { cursor: 1 } }),
      day('2026-12-09', { prompts: 2, scoreSum: 6, toImprove: 2, findings: { 'no-context': 3 }, agents: { 'claude-code': 2 } }),
    ],
    prompts: [prompt('p3cccccccccc', { timestamp: '2026-12-01T00:00:00.000Z', agent: 'cursor', score: 5, text: 'Refactor signals store' })],
    candidates: [{ line: '- use onpush', reason: 'other' }],
  });
  // Data in a repo alice can't see.
  await sync('tok-bob', { repo: 'acme/hidden', developerId: DEV_B, days: [day('2026-12-10')] });
}

beforeAll(async () => {
  db = await testDb();
});
afterAll(async () => {
  await app?.close();
  await db.close();
});
beforeEach(async () => {
  if (app) {
    allReplies.push(...app.replies);
    await app.close();
  }
  await db.reset();
  app = await startApp(db, { now: () => NOW });
  app.github.addUser('tok-alice', { login: 'alice', orgs: ['acme'], repos: { 'acme/web': true, 'acme/api': true } });
  app.github.addUser('tok-bob', { login: 'bob', orgs: ['acme'], repos: { 'acme/web': true, 'acme/hidden': true } });
  await seed();
});

describe('GET /api/overview', () => {
  it('sums every developer’s summaries', async () => {
    expect((await get('/api/overview?repo=acme/web')).body).toEqual({
      repo: 'acme/web',
      prompts: 8,
      deleted: 0,
      toImprove: 5,
      averageScore: 1.88,
      lastPromptAt: '2026-12-10T09:30:00.000Z',
      byAgent: { 'claude-code': 5, copilot: 2, cursor: 1 },
    });
  });

  it('falls back to the start of the last day without shared prompts, and to null without data', async () => {
    await db.query('DELETE FROM prompts');
    expect((await get('/api/overview?repo=acme/web')).body.lastPromptAt).toBe('2026-12-10T00:00:00.000Z');
    expect((await get('/api/overview?repo=acme/api')).body).toEqual({ repo: 'acme/api', prompts: 0, deleted: 0, toImprove: 0, averageScore: 0, lastPromptAt: null, byAgent: {} });
  });
});

describe('GET /api/scores', () => {
  it('daily buckets with empty days as 0', async () => {
    expect((await get('/api/scores?repo=acme/web&since=3d')).body).toEqual({
      bucket: 'day',
      points: [
        { start: '2026-12-07T00:00:00.000Z', prompts: 0, averageScore: 0 },
        { start: '2026-12-08T00:00:00.000Z', prompts: 0, averageScore: 0 },
        { start: '2026-12-09T00:00:00.000Z', prompts: 4, averageScore: 2 },
        { start: '2026-12-10T00:00:00.000Z', prompts: 3, averageScore: 1.33 },
      ],
    });
  });

  it('weekly buckets start on Monday', async () => {
    expect((await get('/api/scores?repo=acme/web&bucket=week&since=14d')).body).toEqual({
      bucket: 'week',
      points: [
        { start: '2026-11-23T00:00:00.000Z', prompts: 0, averageScore: 0 },
        { start: '2026-11-30T00:00:00.000Z', prompts: 1, averageScore: 3 },
        { start: '2026-12-07T00:00:00.000Z', prompts: 7, averageScore: 1.71 },
      ],
    });
  });

  it('defaults to 30 days and validates', async () => {
    expect((await get('/api/scores?repo=acme/web')).body.points).toHaveLength(31);
    expect((await get('/api/scores?repo=acme/web&bucket=month')).status).toBe(400);
    expect((await get('/api/scores?repo=acme/web&since=soon')).status).toBe(400);
  });
});

describe('GET /api/mistakes', () => {
  it('counts findings across developers, most frequent first, with examples from shared prompts', async () => {
    expect((await get('/api/mistakes?repo=acme/web')).body).toEqual({
      items: [
        { ruleId: 'no-context', severity: 'info', count: 4, guidance: '', example: '' },
        { ruleId: 'vague', severity: 'warn', count: 3, guidance: '', example: 'fix it' },
        { ruleId: 'big', severity: 'info', count: 1, guidance: '', example: '' },
      ],
    });
  });

  it('honours since (whole UTC days)', async () => {
    expect((await get('/api/mistakes?repo=acme/web&since=2d')).body.items.map((i: { ruleId: string; count: number }) => [i.ruleId, i.count])).toEqual([
      ['no-context', 4],
      ['vague', 3],
    ]);
  });
});

describe('GET /api/digest', () => {
  it('compares with the previous window of the same length', async () => {
    expect((await get('/api/digest?repo=acme/web')).body).toEqual({
      from: '2026-12-09T12:00:00.000Z',
      to: '2026-12-10T12:00:00.000Z',
      prompts: 3,
      averageScore: 1.33,
      previous: { prompts: 4, averageScore: 2 },
      trend: 'better',
      topMistakes: [{ ruleId: 'vague', count: 2, guidance: '' }],
      hints: [],
      pendingSuggestions: 1,
    });
  });

  it('a 7 day window', async () => {
    const d = (await get('/api/digest?repo=acme/web&since=7d')).body;
    expect(d).toMatchObject({ prompts: 7, averageScore: 1.71, previous: { prompts: 1, averageScore: 3 }, trend: 'better' });
  });

  it('worse, same and no-data', async () => {
    await sync('tok-alice', { developerId: DEV_A, days: [day('2026-12-10', { prompts: 1, scoreSum: 9 })] });
    expect((await get('/api/digest?repo=acme/web')).body.trend).toBe('worse');
    // Snapshots replace: now alice has only 12-10 and bob only 12-09, both averaging 8/3.
    await sync('tok-alice', { developerId: DEV_A, days: [day('2026-12-10', { prompts: 3, scoreSum: 8 })] });
    await sync('tok-bob', { developerId: DEV_B, days: [day('2026-12-09', { prompts: 3, scoreSum: 8 })] });
    expect((await get('/api/digest?repo=acme/web')).body.trend).toBe('same');
    expect((await get('/api/digest?repo=acme/api')).body).toMatchObject({ prompts: 0, trend: 'no-data', pendingSuggestions: 0 });
  });
});

describe('token usage', () => {
  const tu = (input: number) => ({ input, output: 0, cacheWrite: 0, cacheRead: 0 });
  const usageDay = { usagePrompts: 2, tokens: 3_000_000_000, correctionTokens: 1_000 };

  it('sums the synced day totals into the local Overview.usage shape; older clients add nothing', async () => {
    expect((await get('/api/overview?repo=acme/web')).body).not.toHaveProperty('usage');
    await sync('tok-alice', { developerId: DEV_A, days: [day('2026-12-10', { prompts: 2, ...usageDay }), day('2026-12-09')] });
    // Bob's days come from an older client: no usage fields.
    const rows = await db.query<{ tokens: string }>(`SELECT tokens::text FROM day_summaries WHERE repo = 'acme/web' AND day = '2026-12-10' ORDER BY developer_id`);
    expect(rows).toEqual([{ tokens: '3000000000' }, { tokens: '0' }]);
    await sync('tok-bob', { developerId: DEV_B, days: [day('2026-12-08', { usagePrompts: 1, tokens: 500, correctionTokens: 0 })] });
    expect((await get('/api/overview?repo=acme/web')).body.usage).toEqual({
      prompts: 3,
      tokens: 3_000_000_500,
      correctionTokens: 1_000,
    });
  });

  it('rejects negative or fractional token counts', async () => {
    expect((await sync('tok-alice', { developerId: DEV_A, days: [day('2026-12-10', { tokens: -1 })] })).status).toBe(400);
    expect((await sync('tok-alice', { developerId: DEV_A, days: [day('2026-12-10', { tokens: 1.5 })] })).status).toBe(400);
  });

  it('shared prompts carry their usage numbers', async () => {
    const usage = { first: tu(100), corrections: tu(40) };
    await sync('tok-alice', { developerId: DEV_A, prompts: [prompt('p9usage00000', { timestamp: '2026-12-10T11:00:00.000Z', usage })] });
    const items = (await get('/api/prompts?repo=acme/web')).body.items as Array<{ id: string; usage?: unknown }>;
    expect(items.find((i) => i.id === 'p9usage00000')!.usage).toEqual(usage);
    expect(items.find((i) => i.id === 'p1aaaaaaaaaa')).not.toHaveProperty('usage');
  });
});

describe('GET /api/prompts', () => {
  const ids = (body: { items: Array<{ id: string }> }) => body.items.map((i) => i.id.slice(0, 2));

  it('lists shared prompts, newest first, in the local shape', async () => {
    const r = await get('/api/prompts?repo=acme/web');
    expect(r.body.total).toBe(3);
    expect(ids(r.body)).toEqual(['p1', 'p2', 'p3']);
    expect(r.body.items[0]).toEqual({
      id: 'p1aaaaaaaaaa',
      shortId: 'p1aaaaaa',
      agent: 'claude-code',
      sessionId: '',
      timestamp: '2026-12-10T09:30:00.000Z',
      repo: 'acme/web',
      text: 'Fix the signal input bug',
      followUps: ['also add routing tests'],
      outcome: 'accepted',
      score: 3,
      findings: [{ ...vague, guidance: '' }],
    });
  });

  it('sorts by score', async () => {
    expect(ids((await get('/api/prompts?repo=acme/web&sort=score')).body)).toEqual(['p3', 'p1', 'p2']);
  });

  it('keeps only prompts to improve (score above 0)', async () => {
    const page = (await get('/api/prompts?repo=acme/web&improve=1&sort=score')).body;
    expect(ids(page)).toEqual(['p3', 'p1']);
    expect(page.total).toBe(2);
    expect((await get('/api/prompts?repo=acme/web&improve=yes')).status).toBe(400);
  });

  it('searches text and follow-ups, prefix on the last word', async () => {
    expect(ids((await get('/api/prompts?repo=acme/web&q=signal')).body)).toEqual(['p1', 'p3']);
    expect(ids((await get('/api/prompts?repo=acme/web&q=rout')).body)).toEqual(['p1']);
    expect(ids((await get('/api/prompts?repo=acme/web&q=FIX%20sig')).body)).toEqual(['p1']);
    expect(ids((await get(`/api/prompts?repo=acme/web&q=${encodeURIComponent("it's & | !")}`)).body)).toEqual([]);
    expect((await get(`/api/prompts?repo=acme/web&q=${encodeURIComponent('&|!')}`)).body.total).toBe(3);
  });

  it('filters by agent and since, and pages', async () => {
    expect(ids((await get('/api/prompts?repo=acme/web&agent=copilot')).body)).toEqual(['p2']);
    expect(ids((await get('/api/prompts?repo=acme/web&since=2d')).body)).toEqual(['p1', 'p2']);
    const page = (await get('/api/prompts?repo=acme/web&limit=1&offset=1')).body;
    expect(page.total).toBe(3);
    expect(ids(page)).toEqual(['p2']);
  });

  it('validates parameters', async () => {
    for (const q of ['agent=gpt', 'sort=random', 'limit=-1', 'offset=x', 'since=later']) {
      expect((await get(`/api/prompts?repo=acme/web&${q}`)).status, q).toBe(400);
    }
  });
});

describe('repos', () => {
  it('GET /api/v1/repos lists only repos the caller can access', async () => {
    expect((await get('/api/v1/repos')).body).toEqual({
      items: [{ repo: 'acme/web', developers: 2, prompts: 8, averageScore: 1.88, lastActivity: '2026-12-10' }],
    });
  });

  it('GET /api/repos maps onto the local Repos shape', async () => {
    expect((await get('/api/repos?repo=acme/api')).body).toEqual((await get('/api/repos')).body);
    expect((await get('/api/v1/repos?repo=acme/hidden')).body.items).toHaveLength(1);
    expect((await get('/api/repos')).body).toEqual({ items: [{ repo: 'acme/web', current: false, initialized: true, prompts: 8, averageScore: 1.88 }] });
  });
});

describe('suggestions', () => {
  it('lists pending first', async () => {
    await db.query(`INSERT INTO team_suggestions (repo, norm_line, line, reason, status, decided_at) VALUES ('acme/web', 'old', 'Old', '', 'rejected', now())`);
    const r = (await get('/api/suggestions?repo=acme/web')).body;
    expect(r.items.map((s: { line: string; status: string }) => [s.line, s.status])).toEqual([
      ['Use OnPush', 'pending'],
      ['Old', 'rejected'],
    ]);
    expect(r.items[0]).toMatchObject({ id: 1, reason: 'Suggested by 2 developers', source: 'review', ruleId: null, decidedAt: null });
    expect(r.items[0].createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T.*Z$/);
  });

  it('approve opens a PR as the caller, then 409', async () => {
    const r = await app.request('POST', '/api/suggestions/1/approve?repo=acme/web', { token: 'tok-alice' });
    expect(r.body).toEqual({ status: 'pr-opened', url: 'https://github.com/acme/web/pull/1' });
    expect(app.github.prs).toEqual([{ repo: 'acme/web', token: 'tok-alice', id: 1, line: 'Use OnPush', text: '# AGENTS.md\n\n## Learned from askright\n\n- Use OnPush\n' }]);
    const [row] = (await get('/api/suggestions?repo=acme/web')).body.items;
    expect(row).toMatchObject({ status: 'approved', prUrl: 'https://github.com/acme/web/pull/1' });
    expect((await db.query('SELECT pr_url FROM team_suggestions WHERE id = 1'))[0]).toEqual({ pr_url: 'https://github.com/acme/web/pull/1' });
    expect(row.decidedAt).toBe(NOW.toISOString());
    expect((await app.request('POST', '/api/suggestions/1/approve?repo=acme/web', { token: 'tok-alice' })).status).toBe(409);
    expect((await app.request('POST', '/api/suggestions/1/reject?repo=acme/web', { token: 'tok-alice' })).body.error).toBe('Already approved');
  });

  it('approve answers already-in-file when AGENTS.md has the line', async () => {
    app.github.files.set('acme/web', '# AGENTS.md\n\n- use onpush\n');
    expect((await app.request('POST', '/api/suggestions/1/approve?repo=acme/web', { token: 'tok-alice' })).body).toEqual({ status: 'already-in-file' });
    expect(app.github.prs).toEqual([]);
    expect((await get('/api/suggestions?repo=acme/web')).body.items[0]).toMatchObject({ status: 'approved', prUrl: null });
  });

  it('a GitHub failure is 502 and leaves the suggestion pending', async () => {
    app.github.prFailure = new GitHubError(403, 'GitHub POST /repos/acme/web/pulls failed (403): Resource not accessible');
    const r = await app.request('POST', '/api/suggestions/1/approve?repo=acme/web', { token: 'tok-alice' });
    expect(r.status).toBe(502);
    expect(r.body.error).toMatch(/Resource not accessible/);
    expect((await get('/api/suggestions?repo=acme/web')).body.items[0]).toMatchObject({ status: 'pending', decidedAt: null });
    app.github.prFailure = null;
    expect((await app.request('POST', '/api/suggestions/1/approve?repo=acme/web', { token: 'tok-alice' })).body.status).toBe('pr-opened');
  });

  it('reject', async () => {
    expect((await app.request('POST', '/api/suggestions/1/reject?repo=acme/web', { token: 'tok-alice' })).body).toEqual({ status: 'rejected' });
    expect((await get('/api/suggestions?repo=acme/web')).body.items[0].status).toBe('rejected');
    expect((await get('/api/digest?repo=acme/web')).body.pendingSuggestions).toBe(0);
  });

  it('404 for unknown ids and for suggestions of another repo', async () => {
    expect((await app.request('POST', '/api/suggestions/99/approve?repo=acme/web', { token: 'tok-alice' })).status).toBe(404);
    expect((await app.request('POST', '/api/suggestions/1/approve?repo=acme/api', { token: 'tok-alice' })).status).toBe(404);
  });

  it('needs repo access', async () => {
    expect((await app.request('POST', '/api/suggestions/1/approve?repo=acme/hidden', { token: 'tok-alice' })).status).toBe(403);
  });
});

describe('team mode limits', () => {
  it('DELETE is 405 and points to askright delete', async () => {
    for (const path of ['/api/prompts/p1aaaaaaaaaa?repo=acme/web', '/api/prompts?all=1&repo=acme/web']) {
      const r = await app.request('DELETE', path, { token: 'tok-alice' });
      expect(r.status).toBe(405);
      expect(r.body.error).toMatch(/askright delete/);
    }
  });
});

describe('privacy', () => {
  it('no response contains a developer id or an uploader login', async () => {
    // Exercise every read route once more in this test, then check all replies of the file so far.
    const routes = [...['overview', 'prompts', 'scores', 'mistakes', 'digest', 'suggestions', 'repos'].map((p) => `/api/${p}?repo=acme/web`), '/api/v1/repos'];
    for (const path of routes) await get(path);
    const replies = [...allReplies, ...app.replies];
    // Each route requested here answered successfully, so its reply is among those checked below.
    for (const path of routes) expect(app.replies.some((r) => r.path === path && !r.text.includes('"error"')), path).toBe(true);
    for (const r of replies) {
      // Error messages may name the caller themselves; successful answers name nobody.
      if (r.text.includes('"error"')) continue;
      for (const secret of [DEV_A, DEV_B, 'alice', 'bob', 'uploader', 'developer_id', 'developerId']) {
        expect(r.text, `${r.path} leaks ${secret}`).not.toContain(secret);
      }
    }
  });
});
