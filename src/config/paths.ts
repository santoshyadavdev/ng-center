import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

type Env = Record<string, string | undefined>;

/** Machine-level ngcoach folder. Holds only scan bookkeeping, never prompt text. */
export const ngcoachHome = (env: Env = process.env): string =>
  env.NGCOACH_HOME ?? join(homedir(), '.ngcoach');

export const agentHome = (env: Env = process.env): string => env.NGCOACH_AGENT_HOME ?? homedir();

/** Scan checkpoints, the source→repo index and adapter status. */
export const statePath = (env: Env = process.env): string => join(ngcoachHome(env), 'state.db');

/** Git-ignored folder holding a repo's prompts. */
export const repoDataDir = (repo: string): string => join(repo, '.ngcoach', 'data');

export const repoDbPath = (repo: string): string => join(repoDataDir(repo), 'ngcoach.db');

/** A repo is set up for capture once `ngcoach init` has created its database. */
export const isInitialized = (repo: string): boolean => existsSync(repoDbPath(repo));
