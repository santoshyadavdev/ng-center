import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, test } from 'vitest';
import { StateStore } from '../../src/store/index.js';

test('checkpoints round-trip and can be cleared', () => {
  const state = new StateStore(':memory:');
  expect(state.getCheckpoint('/a.jsonl')).toBeNull();
  state.setCheckpoint('/a.jsonl', 'claude-code', 123);
  state.setCheckpoint('/a.jsonl', 'claude-code', 456);
  expect(state.getCheckpoint('/a.jsonl')).toBe(456);
  state.clearCheckpoints();
  expect(state.getCheckpoint('/a.jsonl')).toBeNull();
});

test('the source→repo index is replaced per source and queryable both ways', () => {
  const state = new StateStore(':memory:');
  state.setReposForSource('/a.jsonl', ['/r1', '/r2']);
  state.setReposForSource('/b.jsonl', ['/r2']);
  state.setReposForSource('/a.jsonl', ['/r1']);
  expect(state.reposForSource('/a.jsonl')).toEqual(['/r1']);
  expect(state.sourcesForRepo('/r2')).toEqual(['/b.jsonl']);
  expect(state.allRepos()).toEqual(['/r1', '/r2']);
});

test('resetCheckpointsForRepo forgets only the sources that fed that repo', () => {
  const state = new StateStore(':memory:');
  state.setCheckpoint('/a.jsonl', 'claude-code', 1);
  state.setCheckpoint('/b.jsonl', 'copilot', 2);
  state.setReposForSource('/a.jsonl', ['/r1']);
  state.setReposForSource('/b.jsonl', ['/r2']);
  expect(state.resetCheckpointsForRepo('/r1')).toBe(1);
  expect(state.getCheckpoint('/a.jsonl')).toBeNull();
  expect(state.getCheckpoint('/b.jsonl')).toBe(2);
});

test('adapter stats are upserted per adapter', () => {
  const state = new StateStore(':memory:');
  const stats = {
    adapter: 'cursor' as const,
    sources: 1,
    events: 2,
    skipped: 3,
    outsideRepo: 4,
    notInitialized: 5,
    error: 'boom',
    scannedAt: '2026-12-10T00:00:00.000Z',
  };
  state.setAdapterStats(stats);
  state.setAdapterStats({ ...stats, events: 7, error: null });
  expect(state.listAdapterStats()).toEqual([{ ...stats, events: 7, error: null }]);
});

test('the machine state has no column that could hold prompt text', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'ngc-state-')), 'state.db');
  new StateStore(file).close();
  const db = new DatabaseSync(file);
  const tables = (db.prepare("select name from sqlite_master where type = 'table'").all() as Array<{ name: string }>).map((t) => t.name);
  const columns = tables.flatMap((t) =>
    (db.prepare(`pragma table_info(${t})`).all() as Array<{ name: string }>).map((c) => `${t}.${c.name}`),
  );
  db.close();
  expect(columns.sort()).toEqual(
    [
      'adapter_stats.adapter',
      'adapter_stats.error',
      'adapter_stats.events',
      'adapter_stats.not_initialized',
      'adapter_stats.outside_repo',
      'adapter_stats.scanned_at',
      'adapter_stats.skipped',
      'adapter_stats.sources',
      'checkpoints.adapter',
      'checkpoints.mtime_ms',
      'checkpoints.source',
      'reader_checkpoints.adapter',
      'reader_checkpoints.mtime_ms',
      'reader_checkpoints.reader',
      'reader_checkpoints.source',
      'source_repos.repo',
      'source_repos.source',
    ].sort(),
  );
});
