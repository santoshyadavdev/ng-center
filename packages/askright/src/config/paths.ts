import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

type Env = Record<string, string | undefined>;

/** Machine-level askright folder. Holds only scan bookkeeping, never prompt text. */
export const askrightHome = (env: Env = process.env): string =>
  env.ASKRIGHT_HOME ?? join(homedir(), '.askright');

export const agentHome = (env: Env = process.env): string => env.ASKRIGHT_AGENT_HOME ?? homedir();

/** Scan checkpoints, the source→repo index and adapter status. */
export const statePath = (env: Env = process.env): string => join(askrightHome(env), 'state.db');

/** Git-ignored folder holding a repo's prompts. */
export const repoDataDir = (repo: string): string => join(repo, '.askright', 'data');

export const repoDbPath = (repo: string): string => join(repoDataDir(repo), 'askright.db');

/** A repo is set up for capture once `askright init` has created its database. */
export const isInitialized = (repo: string): boolean => existsSync(repoDbPath(repo));
