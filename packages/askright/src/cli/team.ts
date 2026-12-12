import { parseArgs } from 'node:util';
import { TeamClient, TeamError, type Fetch } from '../team/client.js';
import { GITHUB_SCOPES } from '../team/protocol.js';
import { normalizeServerUrl, readTeamConfig, repoSlug } from '../team/config.js';
import { writeCredential, readCredential } from '../team/credentials.js';
import { githubLogin, pollDeviceToken, requestDeviceCode } from '../team/device.js';
import { SyncError, syncRepo, syncWhenDue, tokenFor, VERSION, type SyncDeps } from '../team/sync.js';
import { openRepoStore, plural, targetRepo, UsageError, type Env, type Write } from './shared.js';
import { readLineSync } from './suggest.js';

export interface TeamDeps extends SyncDeps {
  readLine?: (() => string | null) | null;
}

function serverFor(serverArg: string | undefined, repoArg: string | undefined, cwd: string): string {
  if (serverArg) {
    try {
      return normalizeServerUrl(serverArg);
    } catch (err) {
      throw new UsageError((err as Error).message);
    }
  }
  const { repo } = targetRepo(repoArg, cwd);
  const team = repo ? readTeamConfig(repo) : null;
  if (!team) throw new UsageError('This repo has no team server (.askright/team.json). Pass --server <url>, or run `askright init --team <url>` first.');
  return team.server;
}

/** `askright login [--server <url>]`: sign in to the team server with GitHub (device flow). */
async function cmdLogin(args: string[], write: Write, env: Env, cwd: string, deps: TeamDeps): Promise<number> {
  const { values } = parseArgs({ args, options: { server: { type: 'string' }, repo: { type: 'string' } } });
  const server = serverFor(values.server, values.repo, cwd);
  const fetchImpl = deps.fetch ?? fetch;
  const meta = await new TeamClient(server, VERSION, fetchImpl).meta();
  // The server is named in a committed file; don't let it ask GitHub for more than askright needs.
  const extra = meta.scopes.filter((s) => !(GITHUB_SCOPES as readonly string[]).includes(s));
  if (extra.length) throw new SyncError(`${server} asks for GitHub access askright never needs (${extra.join(', ')}). Not signing in.`);
  // Each team server has its own GitHub OAuth app, so there is no single id to expect. Teams can pin theirs.
  const pinned = env.ASKRIGHT_GITHUB_CLIENT_ID?.trim();
  if (pinned && meta.githubClientId !== pinned) {
    throw new SyncError(`${server} uses GitHub OAuth app ${meta.githubClientId}, not ${pinned} (ASKRIGHT_GITHUB_CLIENT_ID). Not signing in.`);
  }
  const code = await requestDeviceCode(fetchImpl, meta.githubClientId, meta.scopes);
  write(
    `To sign in to ${server}, open ${code.verification_uri} and enter the code ${code.user_code}\n` +
      `GitHub will ask for access to your organizations and repositories (${meta.scopes.join(', ')}): the server uses it to check that you are a member of ${meta.orgs.join(', ')} and can see the repo, and to open AGENTS.md pull requests you approve.\nWaiting for you to approve…\n`,
  );
  const token = await pollDeviceToken(fetchImpl, meta.githubClientId, code, deps.sleep, deps.now);
  const login = await githubLogin(fetchImpl, token.accessToken);
  writeCredential(env, server, { login, ...token });
  write(`Signed in to ${server} as ${login}.\n`);
  return 0;
}

function cmdLogout(args: string[], write: Write, env: Env, cwd: string): number {
  const { values } = parseArgs({ args, options: { server: { type: 'string' }, repo: { type: 'string' } } });
  const server = serverFor(values.server, values.repo, cwd);
  const had = readCredential(env, server) !== null;
  writeCredential(env, server, null);
  write(had ? `Signed out of ${server}.\n` : `You were not signed in to ${server}.\n`);
  return 0;
}

/** `askright sync [--when-due]` */
async function cmdSync(args: string[], write: Write, env: Env, cwd: string, deps: TeamDeps): Promise<number> {
  const { values } = parseArgs({ args, options: { repo: { type: 'string' }, 'when-due': { type: 'boolean', default: false } } });
  const opened = openRepoStore(values.repo, cwd, values['when-due'] ? () => {} : write);
  if (!opened) return values['when-due'] ? 0 : 1;
  opened.store.close();
  if (values['when-due']) {
    if (!readTeamConfig(opened.repo)) return 0;
    const r = await syncWhenDue(opened.repo, env, deps);
    write(`${r}\n`);
    return 0;
  }
  const s = await syncRepo(opened.repo, env, deps);
  write(
    `Synced ${s.repo} to ${s.server} (${s.mode} mode): ${plural(s.days, 'day')} of summaries` +
      (s.mode === 'share' ? `, ${plural(s.storedPrompts, 'prompt')} sent, ${plural(s.deletedPrompts, 'prompt')} removed` : ', no prompt text') +
      '.\n',
  );
  return 0;
}

/** `askright suggest --team [list|approve <n>|reject <n>]`: team-wide AGENTS.md suggestions; approving opens a PR as you. */
async function cmdSuggestTeam(args: string[], write: Write, env: Env, cwd: string, deps: TeamDeps): Promise<number> {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { repo: { type: 'string' }, team: { type: 'boolean' } } });
  const readLine = deps.readLine === undefined ? (process.stdin.isTTY ? readLineSync : null) : deps.readLine;
  const [sub = readLine ? 'review' : 'list', ...ids] = positionals;
  if (!['review', 'list', 'approve', 'reject'].includes(sub)) throw new UsageError(`Unknown suggest command "${sub}".`);
  const opened = openRepoStore(values.repo, cwd, write);
  if (!opened) return 1;
  opened.store.close();
  const team = readTeamConfig(opened.repo);
  if (!team) throw new UsageError('This repo has no team server. Run `askright init --team <url>` first.');
  const slug = repoSlug(opened.repo);
  if (!slug) throw new SyncError('This repo has no GitHub remote.');
  const client = new TeamClient(team.server, VERSION, deps.fetch);
  const cred = await tokenFor(env, client, (deps.now ?? Date.now)());
  if (!cred) throw new SyncError(`Not signed in to ${team.server}. Run \`askright login\`.`);

  const decide = async (id: number, action: 'approve' | 'reject') => {
    const r = await client.decide(cred.accessToken, slug, id, action);
    write(r.status === 'pr-opened' ? `Opened a pull request for #${id}: ${r.url}\n` : r.status === 'already-in-file' ? `#${id} is already in AGENTS.md.\n` : `Rejected #${id}.\n`);
  };
  if (sub === 'approve' || sub === 'reject') {
    if (!ids.length) throw new UsageError(`Give the number of the suggestion to ${sub}.`);
    for (const raw of ids) {
      const id = Number(raw.replace(/^#/, ''));
      if (!Number.isInteger(id)) throw new UsageError(`Invalid suggestion number "${raw}".`);
      await decide(id, sub);
    }
    return 0;
  }
  const pending = (await client.suggestions(cred.accessToken, slug)).items.filter((s) => s.status === 'pending');
  if (!pending.length) {
    write(`No team AGENTS.md suggestions waiting for ${slug}.\n`);
    return 0;
  }
  if (sub === 'list' || !readLine) {
    for (const s of pending) write(`#${s.id}  ${s.line}\n     ${s.reason}\n`);
    return 0;
  }
  write(`${plural(pending.length, 'team suggestion')} for ${slug}. y opens a pull request under your GitHub account, n rejects, Enter skips, q stops.\n\n`);
  for (const s of pending) {
    write(`${s.line}\n  why: ${s.reason}\nOpen a pull request? [y/n/Enter/q] `);
    const answer = readLine()?.trim().toLowerCase() ?? 'q';
    if (answer === 'q') break;
    if (answer === 'y' || answer === 'yes') await decide(s.id, 'approve');
    else if (answer === 'n' || answer === 'no') await decide(s.id, 'reject');
    write('\n');
  }
  return 0;
}

/** Network commands. Returns null for commands that aren't handled here (main() handles those). */
export function mainTeam(argv: string[], write: Write, env: Env, cwd: string, deps: TeamDeps = {}): Promise<number> | null {
  const [command, ...rest] = argv;
  const run = async (fn: () => Promise<number> | number): Promise<number> => {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof TeamError) {
        write(`askright: ${err.message}${err.status === 401 ? ' Run `askright login` again.' : ''}\n`);
        return 1;
      }
      if (err instanceof SyncError || (err instanceof Error && !(err instanceof UsageError) && !(err as { code?: string }).code?.startsWith('ERR_PARSE_ARGS') && command === 'login')) {
        write(`askright: ${err.message}\n`);
        return 1;
      }
      throw err;
    }
  };
  switch (command) {
    case 'login':
      return run(() => cmdLogin(rest, write, env, cwd, deps));
    case 'logout':
      return run(() => cmdLogout(rest, write, env, cwd));
    case 'sync':
      return run(() => cmdSync(rest, write, env, cwd, deps));
    case 'suggest':
      return rest.includes('--team') ? run(() => cmdSuggestTeam(rest, write, env, cwd, deps)) : null;
    default:
      return null;
  }
}
