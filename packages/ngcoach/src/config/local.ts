import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoDataDir } from './paths.js';

/** What leaves the machine in team mode: `private` sends summaries only, `share` also sends redacted prompt text. */
export type SharingMode = 'private' | 'share';

/** This developer's own choices for one repo. Lives in the git-ignored data folder, never committed. */
export interface LocalSettings {
  mode: SharingMode;
  noticeShown: boolean;
  /** Random id the team server knows this developer by (spec §8.2). Created on first use. */
  developerId?: string;
}

const DEFAULTS: LocalSettings = { mode: 'private', noticeShown: false };

export const localSettingsPath = (repo: string) => join(repoDataDir(repo), 'local.json');

export function readLocalSettings(repo: string): LocalSettings {
  const file = localSettingsPath(repo);
  if (!existsSync(file)) return { ...DEFAULTS };
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<LocalSettings>;
    return {
      mode: raw.mode === 'share' ? 'share' : 'private',
      noticeShown: raw.noticeShown === true,
      ...(typeof raw.developerId === 'string' ? { developerId: raw.developerId } : {}),
    };
  } catch {
    return { ...DEFAULTS };
  }
}

export function writeLocalSettings(repo: string, settings: LocalSettings): void {
  mkdirSync(repoDataDir(repo), { recursive: true });
  writeFileSync(localSettingsPath(repo), `${JSON.stringify(settings, null, 2)}\n`);
}
