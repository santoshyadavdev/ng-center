import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** Committed team config (spec §4): only the server URL. */
export interface TeamConfig {
  server: string;
}

export const teamConfigPath = (repo: string) => join(repo, '.askright', 'team.json');

/** A server URL must be https, except on this machine (for trying the server locally). Returns the normalized origin+path. */
export function normalizeServerUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`"${raw}" is not a URL.`);
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) throw new Error(`The team server must use https:// (got ${url.protocol}//).`);
  if (url.search || url.hash || url.username || url.password) throw new Error('The team server URL must not have a query, fragment or credentials.');
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

export function readTeamConfig(repo: string): TeamConfig | null {
  const file = teamConfigPath(repo);
  if (!existsSync(file)) return null;
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as { server?: unknown };
    return typeof raw.server === 'string' ? { server: normalizeServerUrl(raw.server) } : null;
  } catch {
    return null;
  }
}

export function writeTeamConfig(repo: string, config: TeamConfig): void {
  const file = teamConfigPath(repo);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ server: config.server }, null, 2)}\n`);
}

/** "owner/name" (lowercase) of a GitHub remote URL, or null for other hosts. */
export function parseGitHubRemote(url: string): string | null {
  const m =
    /^(?:git@github\.com:|ssh:\/\/git@github\.com(?::\d+)?\/|https:\/\/(?:[^@/]+@)?github\.com\/|git:\/\/github\.com\/)([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/.exec(
      url.trim(),
    );
  return m ? `${m[1]}/${m[2]}`.toLowerCase() : null;
}

/** The GitHub "owner/name" of the repo's `origin` remote (or the first GitHub remote), or null. */
export function repoSlug(repo: string): string | null {
  const git = (...args: string[]) => {
    try {
      return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    } catch {
      return '';
    }
  };
  const origin = parseGitHubRemote(git('remote', 'get-url', 'origin'));
  if (origin) return origin;
  for (const name of git('remote').split('\n').filter(Boolean)) {
    const slug = parseGitHubRemote(git('remote', 'get-url', name));
    if (slug) return slug;
  }
  return null;
}

/** The developer's own git name and email, for name removal. */
export function gitIdentity(repo: string): string[] {
  const out: string[] = [];
  for (const key of ['user.name', 'user.email']) {
    try {
      const v = execFileSync('git', ['-C', repo, 'config', key], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      if (v) out.push(v);
    } catch {
      // not set
    }
  }
  return out;
}

const MARKETPLACE = { source: { source: 'github', repo: 'santoshyadavdev/askright' } };

/**
 * Enable the askright plugin for everyone who opens the repo in Claude Code (spec §4), keeping other settings.
 * Returns true if the file changed.
 */
export function enablePluginForTeam(repo: string): boolean {
  const file = join(repo, '.claude', 'settings.json');
  let settings: Record<string, unknown> = {};
  if (existsSync(file)) {
    try {
      settings = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    } catch {
      throw new Error(`${file} is not valid JSON; fix it and run init again.`);
    }
  }
  const markets = { ...((settings.extraKnownMarketplaces as Record<string, unknown>) ?? {}) };
  const plugins = { ...((settings.enabledPlugins as Record<string, unknown>) ?? {}) };
  if (markets.askright && plugins['askright@askright'] === true) return false;
  markets.askright ??= MARKETPLACE;
  plugins['askright@askright'] = true;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ ...settings, extraKnownMarketplaces: markets, enabledPlugins: plugins }, null, 2)}\n`);
  return true;
}
