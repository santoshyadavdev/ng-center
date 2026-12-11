import { describe, expect, it } from 'vitest';
import { migrate, MIGRATIONS } from '../src/db/migrations.js';
import { pgliteDb } from './helpers/pglite.js';

describe('migrate', () => {
  it('applies once and is idempotent', async () => {
    const db = pgliteDb();
    expect(await migrate(db)).toEqual(MIGRATIONS.map((m) => m.id));
    expect(await migrate(db)).toEqual([]);
    const rows = await db.query<{ id: number }>('SELECT id FROM schema_migrations ORDER BY id');
    expect(rows.map((r) => r.id)).toEqual(MIGRATIONS.map((m) => m.id));
    const tables = await db.query<{ t: string }>(`SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`);
    expect(tables.map((r) => r.t)).toEqual(['candidates', 'day_summaries', 'developers', 'prompts', 'schema_migrations', 'sessions', 'team_suggestions']);
    await db.close();
  });

  it('rolls back a failing migration and applies later ones only after it is fixed', async () => {
    const db = pgliteDb();
    const bad = [...MIGRATIONS, { id: 99, name: 'bad', sql: 'CREATE TABLE x (a int); SELECT nope FROM nowhere;' }];
    await expect(migrate(db, bad)).rejects.toThrow();
    expect(await db.query(`SELECT 1 FROM pg_tables WHERE tablename = 'x'`)).toEqual([]);
    expect(await db.query('SELECT id FROM schema_migrations WHERE id = 99')).toEqual([]);
    expect(await migrate(db, [...MIGRATIONS, { id: 99, name: 'fixed', sql: 'CREATE TABLE x (a int);' }])).toEqual([99]);
    await db.close();
  });
});
