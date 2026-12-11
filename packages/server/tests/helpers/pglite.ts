import { PGlite, type Transaction } from '@electric-sql/pglite';
import type { Db, Queryable } from '../../src/db/db.js';
import { migrate } from '../../src/db/migrations.js';

type Conn = PGlite | Transaction;

const run = async <T>(conn: Conn, sql: string, params: unknown[] = []): Promise<T[]> => {
  // Parameterless calls may hold several statements (migrations): use the simple protocol.
  if (!params.length) {
    const results = await conn.exec(sql);
    return (results.at(-1)?.rows ?? []) as T[];
  }
  return (await conn.query<T>(sql, params)).rows;
};

/** The test database: in-memory Postgres (PGlite) behind the server's Db interface. */
export function pgliteDb(pg = new PGlite()): Db & { pg: PGlite } {
  return {
    pg,
    query: <T>(sql: string, params?: unknown[]) => run<T>(pg, sql, params),
    transaction: <T>(fn: (tx: Queryable) => Promise<T>) =>
      pg.transaction((tx) => fn({ query: <R>(sql: string, params?: unknown[]) => run<R>(tx, sql, params) })),
    close: () => pg.close(),
  };
}

/** A migrated database, plus `reset()` to empty every table between tests. */
export async function testDb() {
  const db = pgliteDb();
  await migrate(db);
  const reset = () =>
    db.query('TRUNCATE day_summaries, prompts, candidates, sessions, developers; TRUNCATE team_suggestions RESTART IDENTITY');
  return Object.assign(db, { reset });
}
