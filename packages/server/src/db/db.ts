/**
 * The tiny database interface the server uses. Plain SQL with $1-style parameters.
 * Implementations: node-postgres in production (./pg.ts), PGlite in tests (tests/helpers/pglite.ts).
 *
 * Portability rules for queries (pg and PGlite convert types differently):
 *  - cast counts and sums to int (`::int`), never return bigint or numeric
 *  - return dates and timestamps as text (`day::text`, `iso(ts)`), never as Date objects
 */
export interface Queryable {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
}

export interface Db extends Queryable {
  /** Run `fn` in one transaction: COMMIT if it resolves, ROLLBACK if it throws. */
  transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}
