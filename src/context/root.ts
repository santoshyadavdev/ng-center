import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

function isAngularRoot(dir: string): boolean {
  if (existsSync(join(dir, 'angular.json'))) return true;
  try {
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    return Boolean(pkg?.dependencies?.['@angular/core'] ?? pkg?.devDependencies?.['@angular/core']);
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
 * 2. Between `cwd` and the git top-level, the first folder whose `package.json` is an Angular project wins,
 *    so sessions started in `src/app` or Nx `apps/web` belong to the workspace.
 * 3. Otherwise the nearest folder with a `package.json` in that range wins.
 * 4. Otherwise the git top-level.
 */
/** The physical path, following symlinks, so one repo always gets the same key; `resolve` if it doesn't exist. */
function physical(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

export function repoRoot(cwd: string, home: string = homedir()): string | null {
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
  const withPkg = chain.filter((dir) => existsSync(join(dir, 'package.json')));
  return withPkg.find(isAngularRoot) ?? withPkg[0] ?? top;
}
