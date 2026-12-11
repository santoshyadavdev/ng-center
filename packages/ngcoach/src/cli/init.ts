import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { isInitialized, repoDataDir, repoDbPath, statePath } from '../config/paths.js';
import { StateStore, Store } from '../store/index.js';
import { enablePluginForTeam, normalizeServerUrl, repoSlug, writeTeamConfig } from '../team/config.js';
import { targetRepo, UsageError, type Env, type Write } from './shared.js';

const IGNORE_LINE = '.ngcoach/data/';
const COVERING = new Set(['.ngcoach/data/', '.ngcoach/data', '/.ngcoach/data/', '/.ngcoach/data', '.ngcoach/', '.ngcoach', '/.ngcoach/', '/.ngcoach']);

/** True if git would ignore `file` (relative to `repo`), so it can't be committed. False when git can't tell. */
export function gitIgnores(repo: string, file: string): boolean {
  return spawnSync('git', ['check-ignore', '-q', '--', file], { cwd: repo, stdio: 'ignore' }).status === 0;
}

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
  const { values } = parseArgs({ args, options: { repo: { type: 'string' }, 'no-history': { type: 'boolean', default: false }, team: { type: 'string' } } });
  let server: string | null = null;
  if (values.team !== undefined) {
    try {
      server = normalizeServerUrl(values.team);
    } catch (err) {
      throw new UsageError(`Invalid --team: ${(err as Error).message}`);
    }
  }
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

  let team = '';
  if (server) {
    writeTeamConfig(repo, { server });
    const plugin = enablePluginForTeam(repo);
    const slug = repoSlug(repo);
    // An existing `.ngcoach/` ignore rule would keep team.json out of git, and the team would never get it.
    const ignoredConfig = gitIgnores(repo, '.ngcoach/team.json');
    team =
      `Team server: ${server} (.ngcoach/team.json)\n` +
      (plugin ? 'Enabled the ngcoach Claude Code plugin for this repo (.claude/settings.json)\n' : '') +
      'Commit .ngcoach/team.json' + (plugin ? ' and .claude/settings.json' : '') + ' so your team uses the same server.\n' +
      (ignoredConfig
        ? 'Warning: .gitignore ignores .ngcoach/team.json, so it cannot be committed. Ignore only .ngcoach/data/ instead of all of .ngcoach/.\n'
        : '') +
      (slug ? '' : 'Warning: this repo has no GitHub remote, so it cannot sync until it has one.\n') +
      'Each developer runs `ngcoach login` once. Only summaries are sent unless they run `ngcoach privacy share`.\n';
  }

  write(
    `${already ? 'ngcoach was already set up in' : 'Set up ngcoach in'} ${repo}\n` +
      `Database: ${repoDbPath(repo)}\n` +
      (ignored ? `Added ${IGNORE_LINE} to .gitignore\n` : '') +
      history +
      team +
      'Run `ngcoach scan` to import prompts.\n',
  );
  return 0;
}
