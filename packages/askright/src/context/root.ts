import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { isInitialized } from '../config/paths.js';

/** Files that only sit at the root of a workspace: workspace configs and lockfiles. */
const WORKSPACE_FILES = [
  'pnpm-workspace.yaml',
  'nx.json',
  'turbo.json',
  'lerna.json',
  'rush.json',
  'pnpm-lock.yaml',
  'package-lock.json',
  'yarn.lock',
  'bun.lock',
  'bun.lockb',
];

/** A folder that holds a whole workspace, not one package of it. */
function isWorkspaceRoot(dir: string): boolean {
  if (WORKSPACE_FILES.some((f) => existsSync(join(dir, f)))) return true;
  try {
    return Boolean(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))?.workspaces);
  } catch {
    return false;
  }
}

/**
 * Resolve the repo a working directory belongs to, for any tech stack.
 *
 * 1. Find the git top-level: the first folder at or above `cwd` that contains `.git` (a folder, or a file
 *    for worktrees and submodules). The home folder and the filesystem root are never inspected, so a
 *    dotfiles repo in the home folder does not count. No git top-level → `null` (not captured).
 * 2. Between `cwd` and the git top-level, the first folder already set up with `askright init` wins, so a repo
 *    keeps its database, privacy choice and deleted prompts when these rules change between versions.
 * 3. Otherwise the first folder with a `package.json` that is a workspace root wins
 *    (a workspace config such as `pnpm-workspace.yaml` or `nx.json`, a lockfile, or a `workspaces` field), so
 *    sessions started in `src/app` or a monorepo's `apps/web` belong to the workspace.
 * 4. Otherwise the nearest folder with a `package.json` in that range wins.
 * 5. Otherwise the git top-level.
 */
/** The physical path, following symlinks, so one repo always gets the same key; `resolve` if it doesn't exist. */
function physical(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

/**
 * `preferInitialized: false` skips rule 2. `askright init` uses it, so setting up a nested package creates that
 * package's own database instead of resetting an ancestor that is already set up.
 */
export function repoRoot(cwd: string, home: string = homedir(), opts: { preferInitialized?: boolean } = {}): string | null {
  const stop = physical(home);
  const chain: string[] = [];
  let top: string | null = null;
  for (let dir = physical(cwd); dir !== stop && dirname(dir) !== dir; dir = dirname(dir)) {
    chain.push(dir);
    if (existsSync(join(dir, '.git'))) {
      top = dir;
      break;
    }
  }
  if (!top) return null;
  const initialized = opts.preferInitialized === false ? undefined : chain.find(isInitialized);
  if (initialized) return initialized;
  const withPkg = chain.filter((dir) => existsSync(join(dir, 'package.json')));
  return withPkg.find(isWorkspaceRoot) ?? withPkg[0] ?? top;
}
