import type { Db } from './db.js';

/**
 * Numbered migrations. Never edit one that has shipped; add a new one.
 *
 * Search: prompts carry a generated `tsvector` column ('simple' configuration, so no stemming and no
 * language guesses) over the text and follow-ups, with a GIN index. PGlite supports the same, so tests
 * exercise the production query.
 */
export const MIGRATIONS: Array<{ id: number; name: string; sql: string }> = [
  {
    id: 1,
    name: 'initial',
    sql: `
CREATE FUNCTION askright_iso(timestamptz) RETURNS text LANGUAGE sql IMMUTABLE AS
  $$ SELECT to_char($1 AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') $$;

CREATE TABLE day_summaries (
  repo text NOT NULL,
  developer_id text NOT NULL,
  day date NOT NULL,
  prompts integer NOT NULL,
  score_sum integer NOT NULL,
  to_improve integer NOT NULL,
  findings jsonb NOT NULL DEFAULT '{}',
  agents jsonb NOT NULL DEFAULT '{}',
  uploader_login text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (repo, developer_id, day)
);
CREATE INDEX day_summaries_repo_day ON day_summaries (repo, day);

CREATE TABLE prompts (
  repo text NOT NULL,
  id text NOT NULL,
  developer_id text NOT NULL,
  timestamp timestamptz NOT NULL,
  agent text NOT NULL,
  text text NOT NULL,
  follow_ups jsonb NOT NULL DEFAULT '[]',
  outcome text NOT NULL,
  score integer NOT NULL,
  findings jsonb NOT NULL DEFAULT '[]',
  uploader_login text,
  received_at timestamptz NOT NULL DEFAULT now(),
  search tsvector GENERATED ALWAYS AS (to_tsvector('simple', text || ' ' || follow_ups::text)) STORED,
  PRIMARY KEY (repo, id)
);
CREATE INDEX prompts_repo_developer ON prompts (repo, developer_id);
CREATE INDEX prompts_repo_timestamp ON prompts (repo, timestamp DESC);
CREATE INDEX prompts_search ON prompts USING gin (search);

CREATE TABLE candidates (
  repo text NOT NULL,
  developer_id text NOT NULL,
  norm_line text NOT NULL,
  line text NOT NULL,
  reason text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (repo, developer_id, norm_line)
);
CREATE INDEX candidates_repo_norm ON candidates (repo, norm_line);

CREATE TABLE team_suggestions (
  id serial PRIMARY KEY,
  repo text NOT NULL,
  norm_line text NOT NULL,
  line text NOT NULL,
  reason text NOT NULL,
  developers integer NOT NULL DEFAULT 2,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  pr_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  UNIQUE (repo, norm_line)
);

CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  login text NOT NULL,
  github_token_enc text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_expires ON sessions (expires_at);
`,
  },
  {
    id: 2,
    name: 'developers',
    sql: `
-- One row per developer id and repo. Sync locks it, so one developer's syncs apply one at a time; it records the
-- account that owns the id (when uploaders are stored) and the snapshot time of the latest private sync.
CREATE TABLE developers (
  repo text NOT NULL,
  developer_id text NOT NULL,
  uploader_login text,
  private_at timestamptz,
  PRIMARY KEY (repo, developer_id)
);
`,
  },
  {
    id: 3,
    name: 'usage',
    sql: `
-- Token usage per day (numbers only; DaySummary in askright/team). Rows from older clients keep 0.
-- Tokens are bigint: cache reads alone can pass 2^31 in a busy day.
ALTER TABLE day_summaries
  ADD COLUMN usage_prompts integer NOT NULL DEFAULT 0,
  ADD COLUMN tokens bigint NOT NULL DEFAULT 0,
  ADD COLUMN correction_tokens bigint NOT NULL DEFAULT 0;
-- A shared prompt's usage: { first, corrections }, each with token counts. NULL when the client sent none.
ALTER TABLE prompts ADD COLUMN usage jsonb;
`,
  },
];

/** Arbitrary constant for pg_advisory_xact_lock, so replicas starting together take turns. */
const LOCK_KEY = 0x6e67636f; // "ngco"

/**
 * Apply pending migrations. Each migration runs in its own transaction that first takes the advisory lock,
 * then re-checks schema_migrations, so a second replica waits and then finds nothing to do.
 * Returns the ids applied by this call.
 */
export async function migrate(db: Db, migrations = MIGRATIONS): Promise<number[]> {
  await db.transaction(async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock($1)', [LOCK_KEY]);
    await tx.query('CREATE TABLE IF NOT EXISTS schema_migrations (id integer PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())');
  });
  const applied: number[] = [];
  for (const m of [...migrations].sort((a, b) => a.id - b.id)) {
    const done = await db.transaction(async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock($1)', [LOCK_KEY]);
      const rows = await tx.query('SELECT 1 FROM schema_migrations WHERE id = $1', [m.id]);
      if (rows.length) return false;
      await tx.query(m.sql);
      await tx.query('INSERT INTO schema_migrations (id, name) VALUES ($1, $2)', [m.id, m.name]);
      return true;
    });
    if (done) applied.push(m.id);
  }
  return applied;
}
