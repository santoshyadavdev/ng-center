import { existsSync, statSync } from 'node:fs';
import { buildProfile, EMPTY_PROFILE, repoRoot } from '../context/index.js';
import type { ProjectProfile, PromptEvent } from '../core/index.js';
import { buildEvents, type Adapter } from '../ingest/index.js';
import { envValues as readEnvValues, redactEvent } from '../redact/index.js';
import { runRules } from '../rules/index.js';
import type { AdapterStats, SourceEntry, StateStore, Store } from '../store/index.js';

export interface ScanOptions {
  /** Machine-level bookkeeping: checkpoints, which repos each source fed, adapter status. */
  state: StateStore;
  /** A repo's store, or null when the repo has not run `askright init`. Called once per repo per scan; the caller closes stores. */
  openRepo: (repo: string) => Store | null;
  adapters: Adapter[];
  home: string;
  rebuild?: boolean;
  /** Maps an event's working directory to its repo, or null outside a git repo. Default `repoRoot`. */
  root?: (cwd: string) => string | null;
  profile?: (repo: string) => ProjectProfile;
  /** Literal values from the repo's `.env*` files, redacted wherever they appear. */
  envValues?: (repo: string) => string[];
  mtime?: (source: string) => number;
  now?: () => Date;
  /** Save adapter stats (default true). The Stop hook reads one log file and must not overwrite a full scan's stats. */
  recordStats?: boolean;
}

export interface ScanResult {
  adapters: AdapterStats[];
}

/** Change time of a source, including an SQLite `-wal` sibling whose writes are not yet checkpointed. */
export function sourceMtime(source: string): number {
  const main = statSync(source).mtimeMs;
  const wal = `${source}-wal`;
  return existsSync(wal) ? Math.max(main, statSync(wal).mtimeMs) : main;
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Memoize a per-key lookup for one scan; a lookup that throws yields `fallback`. */
function cached<T>(fn: (key: string) => T, fallback: (key: string) => T): (key: string) => T {
  const cache = new Map<string, T>();
  return (key) => {
    if (!cache.has(key)) {
      let value: T;
      try {
        value = fn(key);
      } catch {
        value = fallback(key);
      }
      cache.set(key, value);
    }
    return cache.get(key)!;
  };
}

export function scan(opts: ScanOptions): ScanResult {
  const { state, adapters, home } = opts;
  const rootFor = cached(opts.root ?? ((cwd) => repoRoot(cwd)), () => null);
  const profileFor = cached(opts.profile ?? buildProfile, () => EMPTY_PROFILE);
  const envFor = cached(opts.envValues ?? readEnvValues, () => []);
  const mtimeOf = opts.mtime ?? sourceMtime;
  const now = opts.now ?? (() => new Date());

  const stores = new Map<string, Store | null>();
  const storeFor = (repo: string): Store | null => {
    if (!stores.has(repo)) stores.set(repo, opts.openRepo(repo));
    return stores.get(repo)!;
  };

  if (opts.rebuild) {
    state.clearCheckpoints();
    for (const repo of state.allRepos()) storeFor(repo)?.clear();
  }

  const results: AdapterStats[] = [];
  for (const adapter of adapters) {
    const errors: string[] = [];
    let sources: string[] = [];
    const stats = { events: 0, skipped: 0, outsideRepo: 0, notInitialized: 0 };

    try {
      sources = adapter.discover(home);
    } catch (err) {
      errors.push(`discover: ${message(err)}`);
    }

    for (const source of sources) {
      try {
        const mtime = mtimeOf(source);
        if (state.getCheckpoint(source) === mtime) continue;
        const read = adapter.read(source);
        const counts = { events: 0, skipped: read.skipped, outsideRepo: 0, notInitialized: 0 };

        const byRepo = new Map<string, PromptEvent[]>();
        const sameRepo = (a: string | null, b: string | null) => a === b || (a !== null && b !== null && rootFor(a) !== null && rootFor(a) === rootFor(b));
        for (const built of buildEvents(read.turns, sameRepo)) {
          const repo = built.repo === null ? null : rootFor(built.repo);
          if (repo === null) {
            counts.outsideRepo++;
            continue;
          }
          const list = byRepo.get(repo) ?? [];
          list.push({ ...built, repo });
          byRepo.set(repo, list);
        }

        // Also revisit repos this source fed last time, so prompts that moved or vanished are cleared there.
        const repos = new Set([...byRepo.keys(), ...state.reposForSource(source)]);
        const fresh = new Map<string, SourceEntry[]>();
        // Prompts some repo has now: stored there, or deleted there on purpose.
        const owned = new Set<string>();
        for (const repo of byRepo.keys()) {
          const events = byRepo.get(repo)!;
          const store = storeFor(repo);
          if (!store) {
            counts.notInitialized += events.length;
            continue;
          }
          const entries: SourceEntry[] = [];
          const since = store.importSince();
          for (const raw of events) {
            if (store.isDeleted(raw.id)) {
              owned.add(raw.id);
              continue;
            }
            if (since !== null && raw.timestamp < since) continue; // written before `init --no-history`
            let event: PromptEvent;
            try {
              event = redactEvent(raw, { envValues: envFor(repo) });
            } catch {
              counts.skipped++; // fail closed: a prompt that cannot be redacted is not stored
              continue;
            }
            entries.push({ event, findings: runRules(event, profileFor(repo)) });
            owned.add(event.id);
          }
          fresh.set(repo, entries);
          counts.events += entries.length;
        }

        // A prompt still in the source that now belongs to another repo which didn't take it (not set up, or before
        // its `init --no-history` cutoff) stays where it was stored, instead of being dropped from both. A repo's own
        // prompts still follow its own cutoff and deletions.
        const ownerOf = new Map([...byRepo].flatMap(([repo, events]) => events.map((e) => [e.id, repo] as const)));
        const fed: string[] = [];
        for (const repo of repos) {
          const store = storeFor(repo);
          if (!store) continue;
          const entries = fresh.get(repo) ?? [];
          const ids = new Set(entries.map((e) => e.event.id));
          for (const old of store.sourceEntries(source)) {
            const owner = ownerOf.get(old.event.id);
            if (owner !== undefined && owner !== repo && !owned.has(old.event.id) && !ids.has(old.event.id)) entries.push(old);
          }
          store.replaceSource(source, entries);
          if (entries.length) fed.push(repo);
        }

        state.setReposForSource(source, [...new Set([...byRepo.keys(), ...fed])]);
        state.setCheckpoint(source, adapter.id, mtime);
        stats.events += counts.events;
        stats.skipped += counts.skipped;
        stats.outsideRepo += counts.outsideRepo;
        stats.notInitialized += counts.notInitialized;
      } catch (err) {
        errors.push(`${source}: ${message(err)}`);
      }
    }

    const result: AdapterStats = {
      adapter: adapter.id,
      sources: sources.length,
      ...stats,
      error: errors.length ? errors.join('; ') : null,
      scannedAt: now().toISOString(),
    };
    try {
      if (opts.recordStats !== false) state.setAdapterStats(result);
    } catch (err) {
      const failure = `stats: ${message(err)}`;
      result.error = result.error ? `${result.error}; ${failure}` : failure;
    }
    results.push(result);
  }
  return { adapters: results };
}
