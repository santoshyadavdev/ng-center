import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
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

/**
 * Change some settings, re-reading the file right before writing so a concurrent change to another field
 * (for example `askright privacy` while a hook marks the notice as shown) is not overwritten by a stale copy.
 */
export function updateLocalSettings(repo: string, patch: Partial<LocalSettings>): LocalSettings {
  const next = { ...readLocalSettings(repo), ...patch };
  writeLocalSettings(repo, next);
  return next;
}
