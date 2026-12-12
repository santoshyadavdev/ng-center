import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoDataDir } from './paths.js';

/** What leaves the machine in team mode: `private` sends summaries only, `share` also sends redacted prompt text. */
export type SharingMode = 'private' | 'share';

/** This developer's own choices for one repo. Lives in the git-ignored data folder, never committed. */
export interface LocalSettings {
  mode: SharingMode;
  noticeShown: boolean;
  /** Show a short hint in Claude Code when a prompt you send breaks a `warn` rule. Off by default. */
  hints: boolean;
  /** Random id the team server knows this developer by (spec §8.2). Created on first use. */
  developerId?: string;
}

const DEFAULTS: LocalSettings = { mode: 'private', noticeShown: false, hints: false };

export const localSettingsPath = (repo: string) => join(repoDataDir(repo), 'local.json');

export function readLocalSettings(repo: string): LocalSettings {
  const file = localSettingsPath(repo);
  if (!existsSync(file)) return { ...DEFAULTS };
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<LocalSettings>;
    return {
      mode: raw.mode === 'share' ? 'share' : 'private',
      noticeShown: raw.noticeShown === true,
      hints: raw.hints === true,
      ...(typeof raw.developerId === 'string' ? { developerId: raw.developerId } : {}),
    };
  } catch {
    return { ...DEFAULTS };
  }
}

/** Write atomically (temp file + rename), so a reader never sees a half-written file. */
export function writeLocalSettings(repo: string, settings: LocalSettings): void {
  mkdirSync(repoDataDir(repo), { recursive: true });
  const file = localSettingsPath(repo);
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(settings, null, 2)}\n`);
  renameSync(tmp, file);
}

/** How long to wait for another askright process to finish changing the settings. */
const LOCK_WAIT_MS = 2000;
/** A lock older than this was left by a process that died; it is removed. */
const STALE_LOCK_MS = 10_000;

const sleep = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Run `fn` holding the settings lock (`local.json.lock`, created exclusively), so read-change-write steps never interleave. */
function withSettingsLock<T>(repo: string, fn: () => T): T {
  mkdirSync(repoDataDir(repo), { recursive: true });
  const lock = `${localSettingsPath(repo)}.lock`;
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try {
      closeSync(openSync(lock, 'wx'));
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      let age = 0;
      try {
        age = Date.now() - statSync(lock).mtimeMs;
      } catch {
        continue; // released between the two calls
      }
      if (age > STALE_LOCK_MS) {
        rmSync(lock, { force: true });
        continue;
      }
      if (Date.now() > deadline) throw new Error(`askright settings are locked by another askright process (${lock})`);
      sleep(10);
    }
  }
  try {
    return fn();
  } finally {
    rmSync(lock, { force: true });
  }
}

/**
 * Change some settings. The read, change and write happen under a lock, so two askright processes changing
 * different fields at once (for example `askright privacy private` while a hook marks the notice as shown, or
 * `askright hints on`) never write back a stale copy, which could undo a privacy decision.
 */
export function updateLocalSettings(repo: string, patch: Partial<LocalSettings>): LocalSettings {
  return withSettingsLock(repo, () => {
    const next = { ...readLocalSettings(repo), ...patch };
    writeLocalSettings(repo, next);
    return next;
  });
}
