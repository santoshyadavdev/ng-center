/**
 * Runs against a real Postgres when TEST_DATABASE_URL is set (CI starts one); skipped otherwise.
 * The rest of the suite uses PGlite.
 */
import { afterAll, expect, test } from 'vitest';
import { createPgDb } from '../src/db/pg.js';
import { migrate, MIGRATIONS } from '../src/db/migrations.js';
import { prompt, startApp, syncBody } from './helpers/harness.js';

const url = process.env.TEST_DATABASE_URL;
const db = url ? createPgDb(url) : null;
afterAll(() => db?.close());

test.skipIf(!db)('migrations apply once on real Postgres, even when two run at the same time', async () => {
  await db!.query('drop schema public cascade; create schema public');
  const [a, b] = await Promise.all([migrate(db!), migrate(db!)]);
  expect([...a, ...b].sort()).toEqual(MIGRATIONS.map((m) => m.id).sort());
  expect(await migrate(db!)).toEqual([]);
});

test.skipIf(!db)('sync, search and rollback on real Postgres', async () => {
  // Runs on its own too, without the migration test before it.
  await migrate(db!);
  const app = await startApp(db!);
  app.github.addUser('tok', { login: 'dev', orgs: ['acme'], repos: { 'acme/web': true } });
  try {
    const res = await app.request('POST', '/api/v1/sync', {
      token: 'tok',
      headers: { 'x-askright-version': '0.2.0' },
      body: syncBody({ prompts: [prompt('pg1', { text: 'refactor the router guards' })], days: [{ day: '2026-12-08', prompts: 1, scoreSum: 0, toImprove: 0, findings: {}, agents: { 'claude-code': 1 } }] }),
    });
    expect(res.status).toBe(200);
    const found = await app.request('GET', '/api/prompts?repo=acme/web&q=rout', { token: 'tok' });
    expect(found.body.items.map((p: { id: string }) => p.id)).toEqual(['pg1']);
    await expect(
      db!.transaction(async (tx) => {
        await tx.query("delete from prompts where id = 'pg1'");
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect((await app.request('GET', '/api/prompts?repo=acme/web', { token: 'tok' })).body.total).toBe(1);
  } finally {
    await app.close();
  }
});
