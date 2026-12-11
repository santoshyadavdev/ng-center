import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { isInitialized, repoDataDir, repoDbPath, statePath } from '../config/paths.js';
import { StateStore, Store } from '../store/index.js';
import { targetRepo, type Env, type Write } from './shared.js';

const IGNORE_LINE = '.ngcoach/data/';
const COVERING = new Set(['.ngcoach/data/', '.ngcoach/data', '/.ngcoach/data/', '/.ngcoach/data', '.ngcoach/', '.ngcoach', '/.ngcoach/', '/.ngcoach']);

/** Add `.ngcoach/data/` to the repo's .gitignore unless a line already covers it. Returns true if the file changed. */
export function ensureGitignore(repo: string): boolean {
  const file = join(repo, '.gitignore');
  const current = existsSync(file) ? readFileSync(file, 'utf8') : '';
  if (current.split(/\r?\n/).some((line) => COVERING.has(line.trim()))) return false;
  const sep = current === '' || current.endsWith('\n') ? '' : '\n';
  writeFileSync(file, `${current}${sep}${IGNORE_LINE}\n`);
  return true;
}

export function cmdInit(args: string[], write: Write, env: Env, cwd: string): number {
  const { values } = parseArgs({ args, options: { repo: { type: 'string' }, 'no-history': { type: 'boolean', default: false } } });
  const { path, repo } = targetRepo(values.repo, cwd);
  if (repo === null) {
    write(`${path} is not inside a git repository. ngcoach only captures prompts in git repos.\n`);
    return 1;
  }

  const already = isInitialized(repo);
  // .gitignore first: if it cannot be written, the repo must not be set up, or prompts would land in a tracked folder.
  const ignored = ensureGitignore(repo);
  mkdirSync(repoDataDir(repo), { recursive: true });
  const store = new Store(repoDbPath(repo));
  try {
    store.setImportSince(values['no-history'] ? new Date().toISOString() : null);
  } finally {
    store.close();
  }

  let history = '';
  if (!values['no-history']) {
    const state = new StateStore(statePath(env));
    try {
      state.resetCheckpointsForRepo(repo);
    } finally {
      state.close();
    }
    history = 'The next scan also imports earlier prompts for this repo.\n';
  }

  write(
    `${already ? 'ngcoach was already set up in' : 'Set up ngcoach in'} ${repo}\n` +
      `Database: ${repoDbPath(repo)}\n` +
      (ignored ? `Added ${IGNORE_LINE} to .gitignore\n` : '') +
      history +
      'Run `ngcoach scan` to import prompts.\n',
  );
  return 0;
}
