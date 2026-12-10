import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readLocalSettings, writeLocalSettings } from '../config/local.js';
import { isInitialized, repoDataDir, repoDbPath } from '../config/paths.js';
import type { Env } from '../cli/shared.js';
import { Store } from '../store/index.js';
import { TeamClient, TeamError, type Fetch } from './client.js';
import { gitIdentity, readTeamConfig, repoSlug } from './config.js';
import { readCredential, writeCredential, type Credential } from './credentials.js';
import { nextBatch } from './payload.js';

export const IDLE_MS = 15 * 60_000;
export const INTERVAL_MS = 30 * 60_000;
/** A background sync process gives up after this long; the next Stop hook starts a new one. */
export const MAX_WAIT_MS = 35 * 60_000;

export const VERSION: string = (JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string }).version;

export interface SyncDeps {
  fetch?: Fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export class SyncError extends Error {}

/** A usable GitHub token for the server, refreshing an expiring one through the server. Null if not signed in. */
export async function tokenFor(env: Env, client: TeamClient, now: number): Promise<Credential | null> {
  const cred = readCredential(env, client.server);
  if (!cred) return null;
  if (!cred.expiresAt || Date.parse(cred.expiresAt) - now > 60_000) return cred;
  if (!cred.refreshToken) return null;
  try {
    const t = await client.refresh(cred.refreshToken);
    const next: Credential = { login: cred.login, accessToken: t.accessToken, ...(t.refreshToken ? { refreshToken: t.refreshToken } : {}), ...(t.expiresAt ? { expiresAt: t.expiresAt } : {}) };
    writeCredential(env, client.server, next);
    return next;
  } catch {
    return null;
  }
}

export function developerId(repo: string): string {
  const settings = readLocalSettings(repo);
  if (settings.developerId) return settings.developerId;
  const id = randomUUID();
  writeLocalSettings(repo, { ...settings, developerId: id });
  return id;
}

export interface SyncSummary {
  server: string;
  repo: string;
  mode: 'private' | 'share';
  storedPrompts: number;
  deletedPrompts: number;
  days: number;
}

/** Send this repo's data to its team server now (spec §8.2). */
export async function syncRepo(repo: string, env: Env, deps: SyncDeps = {}): Promise<SyncSummary> {
  const now = deps.now ?? Date.now;
  const team = readTeamConfig(repo);
  if (!team) throw new SyncError(`${repo} has no team server. Run \`ngcoach init --team <server url>\` to set one up.`);
  const slug = repoSlug(repo);
  if (!slug) throw new SyncError(`${repo} has no GitHub remote, so the team server can't tell which repo this is.`);
  const client = new TeamClient(team.server, VERSION, deps.fetch);
  const cred = await tokenFor(env, client, now());
  if (!cred) throw new SyncError(`Not signed in to ${team.server}. Run \`ngcoach login\`.`);
  const { mode } = readLocalSettings(repo);
  const devId = developerId(repo);

  let names: string[] = [...gitIdentity(repo), cred.login];
  try {
    names = [...names, ...(await client.names(cred.accessToken, slug)).names];
  } catch (err) {
    if (err instanceof TeamError && (err.status === 401 || err.status === 403 || err.status === 426)) throw err;
    // Without the org's names, the developer's own names are still removed.
  }

  const summary: SyncSummary = { server: team.server, repo: slug, mode, storedPrompts: 0, deletedPrompts: 0, days: 0 };
  for (;;) {
    const store = new Store(repoDbPath(repo));
    try {
      const batch = nextBatch(store, { repo: slug, developerId: devId, mode, names });
      const res = await client.sync(cred.accessToken, batch.request);
      store.recordSynced(batch.sent, batch.removed);
      if (mode === 'private') store.clearSynced();
      summary.storedPrompts += res.storedPrompts;
      summary.deletedPrompts += res.deletedPrompts;
      summary.days = batch.request.days.length;
      if (!batch.more) {
        store.setMeta('last_sync_at', new Date(now()).toISOString());
        store.setMeta('sync_dirty', null);
        return summary;
      }
    } finally {
      store.close();
    }
  }
}

const lockPath = (repo: string) => join(repoDataDir(repo), 'sync.lock');

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** True if another live process holds this repo's sync lock. */
export function syncRunning(repo: string): boolean {
  const file = lockPath(repo);
  if (!existsSync(file)) return false;
  const pid = Number(readFileSync(file, 'utf8'));
  return Number.isInteger(pid) && pid !== process.pid && alive(pid);
}

function acquireLock(repo: string): boolean {
  if (syncRunning(repo)) return false;
  try {
    writeFileSync(lockPath(repo), String(process.pid), { flag: 'wx' });
    return true;
  } catch {
    // A stale lock from a dead process: take it over.
    if (syncRunning(repo)) return false;
    writeFileSync(lockPath(repo), String(process.pid));
    return true;
  }
}

/** Whether there's anything to send, and how long until a send is due (0 = now). */
export function dueIn(store: Store, now: number, startedAt: number): number | null {
  const last = store.lastPromptAt();
  const lastSync = store.getMeta('last_sync_at');
  const dirty = store.getMeta('sync_dirty') === '1';
  if (!dirty && (!last || (lastSync && last <= lastSync))) return null;
  const idle = last ? now - Date.parse(last) : Number.POSITIVE_INFINITY;
  const since = now - (lastSync ? Date.parse(lastSync) : startedAt);
  return Math.max(0, Math.min(IDLE_MS - idle, INTERVAL_MS - since));
}

/**
 * `ngcoach sync --when-due` (started in the background by the Stop hook): wait until 15 minutes pass without a new
 * prompt or 30 minutes since the last send, then send once and exit (spec §8.2a). Only one runs per repo.
 */
export async function syncWhenDue(repo: string, env: Env, deps: SyncDeps = {}): Promise<'sent' | 'nothing' | 'busy' | 'gave-up'> {
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  if (!acquireLock(repo)) return 'busy';
  const started = now();
  try {
    while (now() - started < MAX_WAIT_MS) {
      const store = new Store(repoDbPath(repo));
      let wait: number | null;
      try {
        wait = dueIn(store, now(), started);
      } finally {
        store.close();
      }
      if (wait === null) return 'nothing';
      if (wait === 0) {
        await syncRepo(repo, env, deps);
        return 'sent';
      }
      await sleep(Math.max(wait, 5_000));
    }
    return 'gave-up';
  } finally {
    rmSync(lockPath(repo), { force: true });
  }
}

/** From the Stop hook: start `ngcoach sync --when-due` in the background if this repo is in team mode. */
export function startBackgroundSync(repo: string, env: Env = process.env): boolean {
  if (env.NGCOACH_NO_BACKGROUND_SYNC || !isInitialized(repo) || !readTeamConfig(repo) || syncRunning(repo)) return false;
  const bin = fileURLToPath(new URL('../bin.js', import.meta.url));
  if (!existsSync(bin)) return false;
  spawn(process.execPath, [bin, 'sync', '--when-due', '--repo', repo], { detached: true, stdio: 'ignore', env: { ...process.env, ...env } })
    .on('error', () => {})
    .unref();
  return true;
}
