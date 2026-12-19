import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readLocalSettings, updateLocalSettings } from '../config/local.js';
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
/** Another process is sending this repo's data right now. */
export class SyncBusyError extends SyncError {}

/** A usable GitHub token for the server, refreshing an expiring one through the server. Null if not signed in. */
export async function tokenFor(env: Env, client: TeamClient, now: number): Promise<Credential | null> {
  const cred = readCredential(env, client.server);
  if (!cred) return null;
  if (!cred.expiresAt || Date.parse(cred.expiresAt) - now > 60_000) return cred;
  if (!cred.refreshToken) return null;
  try {
    const t = await client.refresh(cred.refreshToken);
    const next: Credential = { login: cred.login, accessToken: t.accessToken, ...(t.refreshToken ? { refreshToken: t.refreshToken } : {}), ...(t.expiresAt ? { expiresAt: t.expiresAt } : {}) };
    // `askright logout` or `login` may have replaced the sign-in while the refresh ran: never write the old one back.
    const current = readCredential(env, client.server);
    if (current?.refreshToken !== cred.refreshToken || current.login !== cred.login) return current && current.accessToken !== cred.accessToken ? current : null;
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
  updateLocalSettings(repo, { developerId: id });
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
  if (!team) throw new SyncError(`${repo} has no team server. Run \`askright init --team <server url>\` to set one up.`);
  const slug = repoSlug(repo);
  if (!slug) throw new SyncError(`${repo} has no GitHub remote, so the team server can't tell which repo this is.`);
  const client = new TeamClient(team.server, VERSION, deps.fetch);
  const cred = await tokenFor(env, client, now());
  if (!cred) throw new SyncError(`Not signed in to ${team.server}. Run \`askright login\`.`);
  let names: string[] = [...gitIdentity(repo), cred.login];
  try {
    names = [...names, ...(await client.names(cred.accessToken, slug)).names];
  } catch (err) {
    if (err instanceof TeamError && (err.status === 401 || err.status === 403 || err.status === 426)) throw err;
    // Without the org's names, the developer's own names are still removed.
  }

  // One sender at a time per repo (background and `askright sync`), so an older payload can't land after a newer one.
  mkdirSync(repoDataDir(repo), { recursive: true });
  if (!acquireLock(sendLockPath(repo))) throw new SyncBusyError('Another askright sync is sending this repo’s data right now. Try again in a minute.');
  try {
    // The developer id is created under the lock, so two first syncs can't each pick one.
    const devId = developerId(repo);
    const startedAt = new Date(now()).toISOString();
    // Snapshot: the change revision first, then the mode. `askright privacy` writes the mode before marking the change,
    // so a switch either shows up in this mode or leaves a newer revision for the next sync.
    let rev: number;
    const first = new Store(repoDbPath(repo));
    try {
      // What was sent to another server or repo says nothing about this one.
      const target = `${team.server} ${slug}`;
      if (first.getMeta('synced_target') !== target) {
        first.clearSynced();
        first.setMeta('synced_target', target);
      }
      rev = first.changeRevision();
    } finally {
      first.close();
    }
    const { mode } = readLocalSettings(repo);
    const summary: SyncSummary = { server: team.server, repo: slug, mode, storedPrompts: 0, deletedPrompts: 0, days: 0 };
    // Prompts the server didn't store (another developer owns that id there). Not recorded as delivered, so a later
    // sync tries again; skipped for the rest of this one, so it can't send the same batch forever.
    const declined = new Set<string>();
    for (;;) {
      const store = new Store(repoDbPath(repo));
      try {
        // snapshotAt lets the server refuse a share request older than a private one it already applied.
        const batch = nextBatch(store, { repo: slug, developerId: devId, mode, names, snapshotAt: startedAt, skip: declined });
        const res = await client.sync(cred.accessToken, batch.request);
        const stored = Array.isArray(res.storedPromptIds) ? new Set(res.storedPromptIds) : null;
        const delivered = stored ? batch.sent.filter((p) => stored.has(p.id)) : batch.sent;
        for (const p of batch.sent) if (stored && !stored.has(p.id)) declined.add(p.id);
        store.recordSynced(delivered, batch.removed);
        if (mode === 'private') store.clearSynced();
        summary.storedPrompts += res.storedPrompts;
        summary.deletedPrompts += res.deletedPrompts;
        summary.days = batch.request.days.length;
        if (!batch.more) {
          // The start time: deletions from here on are sent again next time (see nextBatch).
          store.setMeta('last_sync_at', startedAt);
          store.setMeta('synced_rev', String(rev));
          return summary;
        }
      } finally {
        store.close();
      }
    }
  } finally {
    rmSync(sendLockPath(repo), { force: true });
  }
}

/** Held by `sync --when-due` while it waits; only one waits per repo. */
const lockPath = (repo: string) => join(repoDataDir(repo), 'sync.lock');
/** Held while data is being sent, by any sync. */
const sendLockPath = (repo: string) => join(repoDataDir(repo), 'send.lock');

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
  return lockHeld(lockPath(repo));
}

function lockHeld(file: string): boolean {
  if (!existsSync(file)) return false;
  const pid = Number(readFileSync(file, 'utf8'));
  return Number.isInteger(pid) && pid !== process.pid && alive(pid);
}

function acquireLock(file: string): boolean {
  if (lockHeld(file)) return false;
  try {
    writeFileSync(file, String(process.pid), { flag: 'wx' });
    return true;
  } catch {
    // A stale lock from a dead process. Only the process that creates the claim file may replace it.
    const claim = `${file}.claim`;
    try {
      writeFileSync(claim, String(process.pid), { flag: 'wx' });
    } catch {
      // Another process is taking over. A claim left by a crashed one is cleared for the next attempt.
      if (!lockHeld(claim)) rmSync(claim, { force: true });
      return false;
    }
    try {
      if (lockHeld(file)) return false;
      writeFileSync(file, String(process.pid));
      return true;
    } finally {
      rmSync(claim, { force: true });
    }
  }
}

/** Whether there's anything to send, and how long until a send is due (0 = now). */
export function dueIn(store: Store, now: number, startedAt: number): number | null {
  if (store.changeRevision() === Number(store.getMeta('synced_rev') ?? 0)) return null;
  const last = store.lastPromptAt();
  const lastSync = store.getMeta('last_sync_at');
  const idle = last ? now - Date.parse(last) : Number.POSITIVE_INFINITY;
  const since = now - (lastSync ? Date.parse(lastSync) : startedAt);
  return Math.max(0, Math.min(IDLE_MS - idle, INTERVAL_MS - since));
}

/**
 * `askright sync --when-due` (started in the background by the Stop hook): wait until 15 minutes pass without a new
 * prompt or 30 minutes since the last send, then send once and exit (spec §8.2a). Only one runs per repo.
 */
export async function syncWhenDue(repo: string, env: Env, deps: SyncDeps = {}): Promise<'sent' | 'nothing' | 'busy' | 'gave-up'> {
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  if (!acquireLock(lockPath(repo))) return 'busy';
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
        try {
          await syncRepo(repo, env, deps);
        } catch (err) {
          // A manual `askright sync` is sending; it covers this.
          if (err instanceof SyncBusyError) return 'busy';
          throw err;
        }
        return 'sent';
      }
      await sleep(Math.max(wait, 5_000));
    }
    return 'gave-up';
  } finally {
    rmSync(lockPath(repo), { force: true });
  }
}

/** From the Stop hook: start `askright sync --when-due` in the background if this repo is in team mode. */
export function startBackgroundSync(repo: string, env: Env = process.env): boolean {
  if (env.ASKRIGHT_NO_BACKGROUND_SYNC || !isInitialized(repo) || !readTeamConfig(repo) || syncRunning(repo)) return false;
  const bin = fileURLToPath(new URL('../bin.js', import.meta.url));
  if (!existsSync(bin)) return false;
  spawn(process.execPath, [bin, 'sync', '--when-due', '--repo', repo], { detached: true, stdio: 'ignore', env: { ...process.env, ...env } })
    .on('error', () => {})
    .unref();
  return true;
}
