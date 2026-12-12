import type { IncomingMessage } from 'node:http';
import { SESSION_PREFIX } from 'askright/team';
import { TtlCache } from './cache.js';
import type { Config } from './config.js';
import { sha256, type TokenCipher } from './crypto.js';
import type { Db } from './db/db.js';
import { GitHubError, type GitHubClient, type GitHubUser } from './github.js';
import { HttpError } from './http.js';

export interface Caller {
  login: string;
  /** The GitHub token, for calls made as the caller (opening a PR). Never log it. */
  githubToken: string;
  /** sha256 of the GitHub token: the cache key. */
  tokenHash: string;
  /** Configured orgs the caller is an active member of. */
  orgs: string[];
}

const FIVE_MINUTES = 5 * 60_000;

/** Map a GitHub failure on the caller's token to our answer. */
export function githubFailure(err: unknown): never {
  if (err instanceof GitHubError) {
    if (err.status === 401) throw new HttpError(401, 'The GitHub token is invalid or expired. Sign in again (askright login).');
    throw new HttpError(502, err.message);
  }
  throw err;
}

/**
 * Resolves bearer tokens to GitHub users and checks org membership and repo access.
 * All three answers are cached for 5 minutes by the sha256 of the GitHub token.
 */
export class Auth {
  private readonly users: TtlCache<GitHubUser>;
  private readonly memberships: TtlCache<string[]>;
  private readonly access: TtlCache<boolean>;

  constructor(
    private readonly config: Config,
    private readonly db: Db,
    private readonly github: GitHubClient,
    private readonly cipher: TokenCipher,
    private readonly now: () => Date,
  ) {
    const clock = () => this.now().getTime();
    this.users = new TtlCache(FIVE_MINUTES, clock);
    this.memberships = new TtlCache(FIVE_MINUTES, clock);
    this.access = new TtlCache(FIVE_MINUTES, clock);
  }

  static bearer(req: IncomingMessage): string {
    const header = req.headers.authorization;
    if (!header) throw new HttpError(401, 'Missing Authorization header. Send "Authorization: Bearer <token>".');
    const m = /^Bearer\s+(\S+)\s*$/i.exec(header);
    if (!m) throw new HttpError(401, 'Malformed Authorization header. Send "Authorization: Bearer <token>".');
    return m[1]!;
  }

  /** A dashboard session token → the GitHub token stored with it. */
  async sessionGithubToken(sessionToken: string): Promise<string> {
    const rows = await this.db.query<{ github_token_enc: string; expired: boolean }>(
      'SELECT github_token_enc, expires_at <= $2 AS expired FROM sessions WHERE token_hash = $1',
      [sha256(sessionToken), this.now().toISOString()],
    );
    const row = rows[0];
    if (!row) throw new HttpError(401, 'Unknown session. Sign in again.');
    if (row.expired) throw new HttpError(401, 'Your session has expired. Sign in again.');
    try {
      return this.cipher.decrypt(row.github_token_enc);
    } catch {
      throw new HttpError(401, 'This session can no longer be read (the server secret changed). Sign in again.');
    }
  }

  /** Resolve a GitHub token to a member of a configured org. */
  async resolveGithubToken(githubToken: string): Promise<Caller> {
    const tokenHash = sha256(githubToken);
    let user: GitHubUser;
    let orgs: string[];
    try {
      user = await this.users.getOrSet(tokenHash, () => this.github.getUser(githubToken));
      orgs = await this.memberships.getOrSet(tokenHash, async () => {
        const answers = await Promise.all(this.config.orgs.map((org) => this.github.isOrgMember(githubToken, org)));
        return this.config.orgs.filter((_, i) => answers[i]);
      });
    } catch (err) {
      githubFailure(err);
    }
    if (!orgs.length) {
      throw new HttpError(403, `${user.login} is not an active member of ${this.config.orgs.join(' or ')} on GitHub, which this server serves.`);
    }
    return { login: user.login, githubToken, tokenHash, orgs };
  }

  /** The caller behind a request's bearer token. */
  async authenticate(req: IncomingMessage): Promise<Caller> {
    const token = Auth.bearer(req);
    const githubToken = token.startsWith(SESSION_PREFIX) ? await this.sessionGithubToken(token) : token;
    return this.resolveGithubToken(githubToken);
  }

  /** Require that `repo` ("owner/name") belongs to a configured org and the caller can pull it. */
  async requireRepo(caller: Caller, repo: string): Promise<void> {
    const [owner, name] = repo.split('/') as [string, string];
    if (!this.config.orgs.includes(owner)) {
      throw new HttpError(403, `${repo} is not owned by ${this.config.orgs.join(' or ')}, which this server serves.`);
    }
    if (!caller.orgs.includes(owner)) throw new HttpError(403, `${caller.login} is not an active member of ${owner}.`);
    let ok: boolean;
    try {
      ok = await this.access.getOrSet(`${caller.tokenHash}:${repo}`, () => this.github.canPull(caller.githubToken, owner, name));
    } catch (err) {
      githubFailure(err);
    }
    if (!ok) throw new HttpError(403, `${caller.login} has no access to ${repo} on GitHub.`);
  }

  /** Like requireRepo, but answers true/false (for listing repos). */
  async canSee(caller: Caller, repo: string): Promise<boolean> {
    try {
      await this.requireRepo(caller, repo);
      return true;
    } catch (err) {
      if (err instanceof HttpError && err.status === 403) return false;
      throw err;
    }
  }
}
