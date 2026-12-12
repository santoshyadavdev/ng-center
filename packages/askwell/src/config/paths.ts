import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

type Env = Record<string, string | undefined>;

/** Machine-level askwell folder. Holds only scan bookkeeping, never prompt text. */
export const askwellHome = (env: Env = process.env): string =>
  env.ASKWELL_HOME ?? join(homedir(), '.askwell');

export const agentHome = (env: Env = process.env): string => env.ASKWELL_AGENT_HOME ?? homedir();

/** Scan checkpoints, the source→repo index and adapter status. */
export const statePath = (env: Env = process.env): string => join(askwellHome(env), 'state.db');

/** Git-ignored folder holding a repo's prompts. */
export const repoDataDir = (repo: string): string => join(repo, '.askwell', 'data');

export const repoDbPath = (repo: string): string => join(repoDataDir(repo), 'askwell.db');

/** A repo is set up for capture once `askwell init` has created its database. */
export const isInitialized = (repo: string): boolean => existsSync(repoDbPath(repo));
