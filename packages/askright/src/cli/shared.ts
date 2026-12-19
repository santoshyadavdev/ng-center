import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { isInitialized, repoDbPath } from '../config/paths.js';
import { repoRoot } from '../context/index.js';
import { Store } from '../store/index.js';

export type Env = Record<string, string | undefined>;
export type Write = (s: string) => void;

export class UsageError extends Error {}

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The repo for `--repo <path>` (resolved against `cwd`) or for `cwd` itself; null outside a git repo. */
export function targetRepo(
  repoArg: string | undefined,
  cwd: string,
  opts: { preferInitialized?: boolean } = {},
): { path: string; repo: string | null } {
  const path = resolve(cwd, repoArg ?? '.');
  if (!existsSync(path)) throw new UsageError(`No such folder: ${path}`);
  return { path, repo: repoRoot(path, undefined, opts) };
}

/**
 * Open the store of an initialized repo. Otherwise print how to set it up and return null;
 * callers exit 1 in that case.
 */
export function openRepoStore(repoArg: string | undefined, cwd: string, write: Write): { repo: string; store: Store } | null {
  const { path, repo } = targetRepo(repoArg, cwd);
  if (repo === null) {
    write(`${path} is not inside a git repository. askright only captures prompts in git repos.\n`);
    return null;
  }
  if (!isInitialized(repo)) {
    write(`askright is not set up in ${repo}. Run \`askright init\` there first.\n`);
    return null;
  }
  return { repo, store: new Store(repoDbPath(repo)) };
}
