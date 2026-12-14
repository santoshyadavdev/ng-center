import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { AgentId } from '../core/index.js';

export interface AdapterStats {
  adapter: AgentId;
  sources: number;
  events: number;
  skipped: number;
  /** Prompts dropped because they were not typed inside a git repo. */
  outsideRepo: number;
  /** Prompts dropped because their repo has not run `askright init`. */
  notInitialized: number;
  error: string | null;
  scannedAt: string;
}

// Machine-level bookkeeping for `scan`. It must never hold prompt text: only file paths, repo paths,
// change times and counts. A test checks the column names to keep it that way.
const SCHEMA = `
  create table if not exists checkpoints (source text primary key, adapter text not null, mtime_ms real not null);
  create table if not exists reader_checkpoints (
    source text primary key, adapter text not null, mtime_ms real not null, reader integer not null
  );
  create table if not exists source_repos (source text not null, repo text not null, primary key (source, repo));
  create index if not exists source_repos_repo on source_repos(repo);
  create table if not exists adapter_stats (
    adapter text primary key,
    sources integer not null,
    events integer not null,
    skipped integer not null,
    outside_repo integer not null,
    not_initialized integer not null,
    error text,
    scanned_at text not null
  );
`;

/**
 * Raise when the readers learn to take something new from logs they have already read (v1: token usage). Each
 * checkpoint records the reader that wrote it and only this version's checkpoints count, so every log is read again once.
 * Checkpoints live in `reader_checkpoints`: builds before v1 write the old `checkpoints` table, so a log one of them
 * rereads (dropping usage) still has no current checkpoint and the next scan here reads it again. Prompts are replaced
 * by id, so deleted prompts stay deleted and rewrites stay attached.
 */
export const READER_VERSION = 1;

export class StateStore {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec('pragma journal_mode = wal; pragma busy_timeout = 5000;');
    this.db.exec(SCHEMA);
  }

  getCheckpoint(source: string): number | null {
    const row = this.db.prepare('select mtime_ms from reader_checkpoints where source = ? and reader = ?').get(source, READER_VERSION) as
      | { mtime_ms: number }
      | undefined;
    return row ? row.mtime_ms : null;
  }

  setCheckpoint(source: string, adapter: AgentId, mtimeMs: number): void {
    this.db
      .prepare(
        `insert into reader_checkpoints (source, adapter, mtime_ms, reader) values (?, ?, ?, ?)
         on conflict(source) do update set adapter = excluded.adapter, mtime_ms = excluded.mtime_ms, reader = excluded.reader`,
      )
      .run(source, adapter, mtimeMs, READER_VERSION);
  }

  clearCheckpoints(): void {
    this.db.exec('delete from checkpoints; delete from reader_checkpoints;');
  }

  reposForSource(source: string): string[] {
    const rows = this.db.prepare('select repo from source_repos where source = ? order by repo').all(source) as unknown as Array<{
      repo: string;
    }>;
    return rows.map((r) => r.repo);
  }

  /** Record every repo a log file fed, initialized or not, so `askright init` can import earlier prompts. */
  setReposForSource(source: string, repos: string[]): void {
    this.db.exec('begin immediate');
    try {
      this.db.prepare('delete from source_repos where source = ?').run(source);
      const insert = this.db.prepare('insert or ignore into source_repos (source, repo) values (?, ?)');
      for (const repo of repos) insert.run(source, repo);
      this.db.exec('commit');
    } catch (err) {
      this.db.exec('rollback');
      throw err;
    }
  }

  sourcesForRepo(repo: string): string[] {
    const rows = this.db.prepare('select source from source_repos where repo = ? order by source').all(repo) as unknown as Array<{
      source: string;
    }>;
    return rows.map((r) => r.source);
  }

  allRepos(): string[] {
    const rows = this.db.prepare('select distinct repo from source_repos order by repo').all() as unknown as Array<{ repo: string }>;
    return rows.map((r) => r.repo);
  }

  /** Forget the checkpoints of every log file that fed `repo`, so the next scan re-reads them. */
  resetCheckpointsForRepo(repo: string): number {
    const result = this.db
      .prepare('delete from reader_checkpoints where source in (select source from source_repos where repo = ?)')
      .run(repo);
    this.db.prepare('delete from checkpoints where source in (select source from source_repos where repo = ?)').run(repo);
    return Number(result.changes);
  }

  setAdapterStats(s: AdapterStats): void {
    this.db
      .prepare(
        `insert into adapter_stats (adapter, sources, events, skipped, outside_repo, not_initialized, error, scanned_at)
         values (?, ?, ?, ?, ?, ?, ?, ?)
         on conflict(adapter) do update set sources = excluded.sources, events = excluded.events,
           skipped = excluded.skipped, outside_repo = excluded.outside_repo, not_initialized = excluded.not_initialized,
           error = excluded.error, scanned_at = excluded.scanned_at`,
      )
      .run(s.adapter, s.sources, s.events, s.skipped, s.outsideRepo, s.notInitialized, s.error, s.scannedAt);
  }

  listAdapterStats(): AdapterStats[] {
    const rows = this.db.prepare('select * from adapter_stats order by adapter').all() as unknown as Array<{
      adapter: AgentId;
      sources: number;
      events: number;
      skipped: number;
      outside_repo: number;
      not_initialized: number;
      error: string | null;
      scanned_at: string;
    }>;
    return rows.map((r) => ({
      adapter: r.adapter,
      sources: r.sources,
      events: r.events,
      skipped: r.skipped,
      outsideRepo: r.outside_repo,
      notInitialized: r.not_initialized,
      error: r.error,
      scannedAt: r.scanned_at,
    }));
  }

  close(): void {
    this.db.close();
  }
}
