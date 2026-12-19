import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CLI, day, prompt, startApp, syncBody } from './helpers/harness.js';
import { testDb } from './helpers/pglite.js';

let db: Awaited<ReturnType<typeof testDb>>;
let app: Awaited<ReturnType<typeof startApp>>;

const DEV_A = 'dev-aaaa-0001';
const DEV_B = 'dev-bbbb-0002';
const DEV_C = 'dev-cccc-0003';

async function start(storeUploader = true) {
  await app?.close();
  app = await startApp(db, { config: { storeUploader } });
  for (const [token, login] of [['tok-alice', 'alice'], ['tok-bob', 'bob'], ['tok-carol', 'carol']] as const) {
    app.github.addUser(token, { login, orgs: ['acme'], repos: { 'acme/web': true, 'acme/api': true } });
  }
}

const sync = (token: string, body: Record<string, unknown>) => app.request('POST', '/api/v1/sync', { token, headers: CLI, body: syncBody(body) });
const promptRows = () => db.query<{ id: string; developer_id: string; uploader_login: string | null; text: string }>('SELECT id, developer_id, uploader_login, text FROM prompts ORDER BY id');
const dayRows = () => db.query<{ day: string; developer_id: string; prompts: number }>('SELECT day::text AS day, developer_id, prompts FROM day_summaries ORDER BY developer_id, day');

beforeAll(async () => {
  db = await testDb();
});
afterAll(async () => {
  await app?.close();
  await db.close();
});
beforeEach(async () => {
  await db.reset();
  await start();
});

describe('POST /api/v1/sync', () => {
  it('stores days and prompts and returns counts', async () => {
    const r = await sync('tok-alice', { developerId: DEV_A, days: [day('2026-12-08'), day('2026-12-09', { prompts: 3 })], prompts: [prompt('p1'), prompt('p2')] });
    expect(r).toMatchObject({ status: 200, body: { storedPrompts: 2, deletedPrompts: 0 } });
    expect(await dayRows()).toEqual([
      { day: '2026-12-08', developer_id: DEV_A, prompts: 1 },
      { day: '2026-12-09', developer_id: DEV_A, prompts: 3 },
    ]);
    expect((await promptRows()).map((p) => [p.id, p.uploader_login])).toEqual([
      ['p1', 'alice'],
      ['p2', 'alice'],
    ]);
  });

  it('replaces the day snapshot of that developer only', async () => {
    await sync('tok-alice', { developerId: DEV_A, days: [day('2026-12-08'), day('2026-12-09')] });
    await sync('tok-bob', { developerId: DEV_B, days: [day('2026-12-08')] });
    await sync('tok-alice', { developerId: DEV_A, days: [day('2026-12-10', { prompts: 5 })] });
    expect(await dayRows()).toEqual([
      { day: '2026-12-10', developer_id: DEV_A, prompts: 5 },
      { day: '2026-12-08', developer_id: DEV_B, prompts: 1 },
    ]);
  });

  it('upserts prompts by (repo, id)', async () => {
    await sync('tok-alice', { developerId: DEV_A, prompts: [prompt('p1')] });
    await sync('tok-alice', { developerId: DEV_A, prompts: [prompt('p1', { text: 'changed' }), prompt('p1', { text: 'changed twice' })] });
    expect((await promptRows()).map((p) => p.text)).toEqual(['changed twice']);
    await sync('tok-alice', { repo: 'acme/api', developerId: DEV_A, prompts: [prompt('p1')] });
    expect(await promptRows()).toHaveLength(2);
  });

  it('private mode deletes that developer’s prompts but keeps summaries', async () => {
    await sync('tok-alice', { developerId: DEV_A, prompts: [prompt('a1'), prompt('a2')] });
    await sync('tok-bob', { developerId: DEV_B, prompts: [prompt('b1')] });
    const r = await sync('tok-alice', { developerId: DEV_A, mode: 'private', days: [day('2026-12-09')] });
    expect(r.body).toEqual({ storedPrompts: 0, deletedPrompts: 2, storedPromptIds: [] });
    expect((await promptRows()).map((p) => p.id)).toEqual(['b1']);
    expect(await dayRows()).toHaveLength(1);
  });

  it('private mode refuses prompts', async () => {
    const r = await sync('tok-alice', { developerId: DEV_A, mode: 'private', prompts: [prompt('a1')] });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/prompts must be \[\] in private mode/);
  });

  it('deleteAll removes everything of that developer first', async () => {
    await sync('tok-alice', { developerId: DEV_A, days: [day('2026-12-08')], prompts: [prompt('a1')], candidates: [{ line: 'x', reason: 'y' }] });
    await sync('tok-bob', { developerId: DEV_B, days: [day('2026-12-08')], prompts: [prompt('b1')] });
    const r = await sync('tok-alice', { developerId: DEV_A, deleteAll: true });
    expect(r.body).toEqual({ storedPrompts: 0, deletedPrompts: 1, storedPromptIds: [] });
    expect((await promptRows()).map((p) => p.id)).toEqual(['b1']);
    expect((await dayRows()).map((d) => d.developer_id)).toEqual([DEV_B]);
    expect(await db.query('SELECT 1 FROM candidates')).toEqual([]);
  });

  it('deletedPromptIds only touch the sender’s own prompts', async () => {
    await sync('tok-alice', { developerId: DEV_A, prompts: [prompt('a1'), prompt('a2')] });
    await sync('tok-bob', { developerId: DEV_B, prompts: [prompt('b1')] });
    const r = await sync('tok-bob', { developerId: DEV_B, deletedPromptIds: ['a1', 'b1', 'missing'] });
    expect(r.body.deletedPrompts).toBe(1);
    expect((await promptRows()).map((p) => p.id)).toEqual(['a1', 'a2']);
  });

  it('a prompt id held by another developer is not overwritten', async () => {
    await sync('tok-alice', { developerId: DEV_A, prompts: [prompt('same', { text: 'alice' })] });
    const r = await sync('tok-bob', { developerId: DEV_B, prompts: [prompt('same', { text: 'bob' }), prompt('b1')] });
    expect(r.body.storedPrompts).toBe(1);
    expect(r.body.storedPromptIds).toEqual(['b1']);
    expect((await promptRows()).find((p) => p.id === 'same')).toMatchObject({ developer_id: DEV_A, text: 'alice' });
  });

  it('with uploaders stored, another account using the same developer id is refused and changes nothing', async () => {
    await sync('tok-alice', { developerId: DEV_A, days: [day('2026-12-08')], prompts: [prompt('a1'), prompt('a2')], candidates: [{ line: 'Keep', reason: '' }] });
    for (const body of [{ deletedPromptIds: ['a1'] }, { mode: 'private' }, { prompts: [prompt('a2', { text: 'bob' })] }, { days: [], candidates: [] }]) {
      const r = await sync('tok-bob', { developerId: DEV_A, ...body });
      expect(r.status).toBe(403);
      expect(r.body.error).toMatch(/another GitHub account/);
    }
    expect(await dayRows()).toEqual([{ day: '2026-12-08', developer_id: DEV_A, prompts: 1 }]);
    expect(await db.query('SELECT line FROM candidates')).toEqual([{ line: 'Keep' }]);
    expect((await promptRows()).map((p) => [p.id, p.text])).toEqual([
      ['a1', 'prompt a1'],
      ['a2', 'prompt a2'],
    ]);
    expect((await sync('tok-alice', { developerId: DEV_A, deletedPromptIds: ['a1'] })).body.deletedPrompts).toBe(1);
  });

  it('another account is refused even when the developer id holds only AGENTS.md lines', async () => {
    await sync('tok-alice', { developerId: DEV_A, candidates: [{ line: 'Keep', reason: '' }] });
    expect((await sync('tok-bob', { developerId: DEV_A, candidates: [] })).status).toBe(403);
    expect(await db.query('SELECT line FROM candidates')).toEqual([{ line: 'Keep' }]);
  });

  it('refuses a share request built before a private one it already applied', async () => {
    await sync('tok-alice', { developerId: DEV_A, prompts: [prompt('a1')], snapshotAt: '2026-12-10T10:00:00.000Z' });
    await sync('tok-alice', { developerId: DEV_A, mode: 'private', snapshotAt: '2026-12-10T11:00:00.000Z' });
    const stale = await sync('tok-alice', { developerId: DEV_A, prompts: [prompt('a1')], snapshotAt: '2026-12-10T10:30:00.000Z' });
    expect(stale.status).toBe(409);
    expect(await promptRows()).toEqual([]);
    // A share request made after going private (the developer switched back) is fine.
    expect((await sync('tok-alice', { developerId: DEV_A, prompts: [prompt('a1')], snapshotAt: '2026-12-10T12:00:00.000Z' })).status).toBe(200);
    expect(await promptRows()).toHaveLength(1);
  });

  it('with uploaders stored, rows uploaded without a login can be deleted by anyone with the developer id', async () => {
    await start(false);
    await sync('tok-alice', { developerId: DEV_A, prompts: [prompt('a1')] });
    await start(true);
    expect((await sync('tok-bob', { developerId: DEV_A, deletedPromptIds: ['a1'] })).body.deletedPrompts).toBe(1);
  });

  it('with ASKRIGHT_STORE_UPLOADER=false no login is stored and the developer id alone decides', async () => {
    await start(false);
    await sync('tok-alice', { developerId: DEV_A, days: [day('2026-12-08')], prompts: [prompt('a1'), prompt('a2')] });
    expect((await promptRows()).every((p) => p.uploader_login === null)).toBe(true);
    expect(await db.query('SELECT 1 FROM day_summaries WHERE uploader_login IS NOT NULL')).toEqual([]);
    expect((await sync('tok-bob', { developerId: DEV_A, deletedPromptIds: ['a1'] })).body.deletedPrompts).toBe(1);
  });

  it('validates the body', async () => {
    const bad = [
      { repo: 'Not A Repo' },
      { developerId: 'short' },
      { mode: 'loud' },
      { prompts: [prompt('p', { timestamp: 'yesterday' })] },
      { days: [day('2026-12-08'), day('2026-12-08')] },
      { days: [day('2026-02-31x')] },
    ];
    for (const b of bad) {
      const r = await sync('tok-alice', { developerId: DEV_A, ...b });
      expect(r.status, JSON.stringify(b)).toBe(400);
      expect(r.body.error).toMatch(/Invalid sync request/);
    }
  });

  it('checks access to the repo in the body', async () => {
    expect((await sync('tok-alice', { repo: 'acme/private' })).status).toBe(403);
    expect((await sync('tok-alice', { repo: 'other/web' })).status).toBe(403);
    expect(await dayRows()).toEqual([]);
  });

  it('rolls back the whole sync when a statement fails', async () => {
    await sync('tok-alice', { developerId: DEV_A, days: [day('2026-12-08')] });
    // Out of int range: the insert fails after the summaries were already replaced in the transaction.
    const r = await sync('tok-alice', { developerId: DEV_A, days: [day('2026-12-09')], prompts: [prompt('p', { score: 2 ** 40 })] });
    expect(r.status).toBe(500);
    expect(r.body).toEqual({ error: 'Internal server error' });
    expect((await dayRows()).map((d) => d.day)).toEqual(['2026-12-08']);
  });
});

describe('team suggestions from candidates', () => {
  const suggestions = () => db.query<{ line: string; norm_line: string; repo: string; status: string }>('SELECT repo, line, norm_line, status FROM team_suggestions ORDER BY id');

  it('promotes a line once two developers of the repo share it', async () => {
    await sync('tok-alice', { developerId: DEV_A, candidates: [{ line: '- Use OnPush everywhere', reason: 'r1' }, { line: 'Only alice', reason: '' }] });
    expect(await suggestions()).toEqual([]);
    await sync('tok-bob', { repo: 'acme/api', developerId: DEV_B, candidates: [{ line: 'use onpush   EVERYWHERE', reason: 'r2' }] });
    expect(await suggestions()).toEqual([]);
    await sync('tok-bob', { developerId: DEV_B, candidates: [{ line: 'use onpush   EVERYWHERE', reason: 'r2' }] });
    expect(await suggestions()).toEqual([{ repo: 'acme/web', line: 'Use OnPush everywhere', norm_line: 'use onpush everywhere', status: 'pending' }]);
    await sync('tok-carol', { developerId: DEV_C, candidates: [{ line: 'Use OnPush everywhere', reason: 'r3' }] });
    expect(await suggestions()).toHaveLength(1);
    expect(await db.query('SELECT developers FROM team_suggestions')).toEqual([{ developers: 3 }]);
  });

  it('the same developer twice does not count, and a decided suggestion is not re-added', async () => {
    await sync('tok-alice', { developerId: DEV_A, candidates: [{ line: 'X', reason: '' }, { line: '- x', reason: '' }] });
    expect(await suggestions()).toEqual([]);
    await sync('tok-bob', { developerId: DEV_B, candidates: [{ line: 'x', reason: '' }] });
    await db.query(`UPDATE team_suggestions SET status = 'rejected'`);
    await sync('tok-carol', { developerId: DEV_C, candidates: [{ line: 'x', reason: '' }] });
    expect((await suggestions()).map((s) => s.status)).toEqual(['rejected']);
  });

  it('rejects a candidate with a line break, which would add more than one line to AGENTS.md', async () => {
    const r = await sync('tok-alice', { developerId: DEV_A, candidates: [{ line: 'Use OnPush\n## Injected', reason: '' }] });
    expect(r.status).toBe(400);
    expect(await db.query('SELECT 1 FROM candidates')).toEqual([]);
  });

  it('replaces the developer’s candidates on every sync', async () => {
    await sync('tok-alice', { developerId: DEV_A, candidates: [{ line: 'old', reason: '' }] });
    await sync('tok-alice', { developerId: DEV_A, candidates: [{ line: 'new', reason: '' }] });
    expect(await db.query('SELECT norm_line FROM candidates')).toEqual([{ norm_line: 'new' }]);
  });
});
