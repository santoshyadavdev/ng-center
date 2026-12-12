import { createHash } from 'node:crypto';
import { appendLineToText } from 'askright/team';

/**
 * The pull request branch for an AGENTS.md line. Named after the line, not the suggestion id: ids can be reused
 * after a database restore, and an existing branch must only ever be reused for the same line.
 */
export function agentsBranch(line: string): string {
  return `askright/agents-md-${createHash('sha256').update(line.trim()).digest('hex').slice(0, 16)}`;
}

/** A GitHub call failed. `status` is GitHub's HTTP status, or 0 for a network failure. */
export class GitHubError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface GitHubUser {
  login: string;
  id: number;
}

export interface OAuthTokens {
  accessToken: string;
  refreshToken?: string;
  /** ISO time the access token expires, when GitHub said (expires_in). */
  expiresAt?: string;
}

export type AgentsPrResult = { status: 'pr-opened'; url: string } | { status: 'already-in-file' };

/** Everything the server asks GitHub. Tests use a fake. Never log the tokens passed in. */
export interface GitHubClient {
  /** GET /user. Throws GitHubError(401) for a bad token. */
  getUser(token: string): Promise<GitHubUser>;
  /** GET /user/memberships/orgs/{org}: true only for state 'active'. */
  isOrgMember(token: string, org: string): Promise<boolean>;
  /** GET /repos/{owner}/{repo}: permissions.pull. False when GitHub hides the repo (404). */
  canPull(token: string, owner: string, repo: string): Promise<boolean>;
  /** Org member logins plus their display names (GET /orgs/{org}/members, GET /users/{login}), at most `max` members. */
  orgMemberNames(token: string, org: string, max: number): Promise<string[]>;
  /** Web flow code exchange. */
  exchangeCode(code: string, redirectUri: string): Promise<OAuthTokens>;
  /** Refresh an expiring user token. */
  refresh(refreshToken: string): Promise<OAuthTokens>;
  /** Open a PR that appends `line` to AGENTS.md on the default branch, as the token's user. */
  openAgentsPr(token: string, owner: string, repo: string, suggestion: { id: number; line: string }): Promise<AgentsPrResult>;
}

type FetchFn = typeof fetch;

export interface FetchGitHubOptions {
  clientId: string;
  clientSecret: string;
  fetch?: FetchFn;
  apiUrl?: string;
  webUrl?: string;
  now?: () => Date;
}

const seg = (s: string) => encodeURIComponent(s);
const refPath = (branch: string) => branch.split('/').map(seg).join('/');
const truncate = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** The real client: GitHub's REST API over fetch. */
export class FetchGitHub implements GitHubClient {
  private readonly fetch: FetchFn;
  private readonly api: string;
  private readonly web: string;
  private readonly now: () => Date;

  constructor(private readonly opts: FetchGitHubOptions) {
    this.fetch = opts.fetch ?? fetch;
    this.api = opts.apiUrl ?? 'https://api.github.com';
    this.web = opts.webUrl ?? 'https://github.com';
    this.now = opts.now ?? (() => new Date());
  }

  private async call(token: string, method: string, path: string, body?: unknown): Promise<{ status: number; data: any }> {
    let res: Response;
    try {
      res = await this.fetch(`${this.api}${path}`, {
        method,
        headers: {
          accept: 'application/vnd.github+json',
          authorization: `Bearer ${token}`,
          'x-github-api-version': '2022-11-28',
          'user-agent': 'askright-server',
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (err) {
      throw new GitHubError(0, `GitHub is unreachable: ${(err as Error).message}`);
    }
    const text = await res.text();
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    return { status: res.status, data };
  }

  /** Call and require a 2xx answer. */
  private async ok(token: string, method: string, path: string, body?: unknown): Promise<any> {
    const r = await this.call(token, method, path, body);
    if (r.status < 200 || r.status > 299) throw this.error(r, method, path);
    return r.data;
  }

  private error(r: { status: number; data: any }, method: string, path: string): GitHubError {
    const detail = typeof r.data?.message === 'string' ? r.data.message : 'no message';
    return new GitHubError(r.status, `GitHub ${method} ${path.replace(/\?.*$/, '')} failed (${r.status}): ${detail}`);
  }

  async getUser(token: string): Promise<GitHubUser> {
    const data = await this.ok(token, 'GET', '/user');
    return { login: String(data.login), id: Number(data.id) };
  }

  async isOrgMember(token: string, org: string): Promise<boolean> {
    const r = await this.call(token, 'GET', `/user/memberships/orgs/${seg(org)}`);
    if (r.status === 200) return r.data?.state === 'active';
    if (r.status === 404 || r.status === 403) return false;
    throw this.error(r, 'GET', `/user/memberships/orgs/${org}`);
  }

  async canPull(token: string, owner: string, repo: string): Promise<boolean> {
    const r = await this.call(token, 'GET', `/repos/${seg(owner)}/${seg(repo)}`);
    if (r.status === 200) return r.data?.permissions?.pull === true;
    if (r.status === 404 || r.status === 403) return false;
    throw this.error(r, 'GET', `/repos/${owner}/${repo}`);
  }

  async orgMemberNames(token: string, org: string, max: number): Promise<string[]> {
    const logins: string[] = [];
    for (let page = 1; logins.length < max; page++) {
      const batch = (await this.ok(token, 'GET', `/orgs/${seg(org)}/members?per_page=100&page=${page}`)) as Array<{ login: string }>;
      logins.push(...batch.map((m) => m.login));
      if (batch.length < 100) break;
    }
    const members = logins.slice(0, max);
    const names = new Set(members);
    // Display names, ten requests at a time. A failed lookup only loses that one name.
    for (let i = 0; i < members.length; i += 10) {
      const users = await Promise.all(members.slice(i, i + 10).map((login) => this.ok(token, 'GET', `/users/${seg(login)}`).catch(() => null)));
      for (const u of users) if (u && typeof u.name === 'string' && u.name.trim()) names.add(u.name.trim());
    }
    return [...names];
  }

  private async tokenRequest(params: Record<string, string>): Promise<OAuthTokens> {
    let res: Response;
    try {
      res = await this.fetch(`${this.web}/login/oauth/access_token`, {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json', 'user-agent': 'askright-server' },
        body: JSON.stringify({ client_id: this.opts.clientId, client_secret: this.opts.clientSecret, ...params }),
      });
    } catch (err) {
      throw new GitHubError(0, `GitHub is unreachable: ${(err as Error).message}`);
    }
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!res.ok || !data || typeof data.access_token !== 'string') {
      const why = typeof data?.error_description === 'string' ? data.error_description : typeof data?.error === 'string' ? data.error : `HTTP ${res.status}`;
      // GitHub answers 200 with an error field for bad codes and refresh tokens.
      throw new GitHubError(res.ok ? 401 : res.status, `GitHub sign-in failed: ${why}`);
    }
    const tokens: OAuthTokens = { accessToken: data.access_token };
    if (typeof data.refresh_token === 'string') tokens.refreshToken = data.refresh_token;
    if (typeof data.expires_in === 'number') tokens.expiresAt = new Date(this.now().getTime() + data.expires_in * 1000).toISOString();
    return tokens;
  }

  exchangeCode(code: string, redirectUri: string): Promise<OAuthTokens> {
    return this.tokenRequest({ code, redirect_uri: redirectUri });
  }

  refresh(refreshToken: string): Promise<OAuthTokens> {
    return this.tokenRequest({ grant_type: 'refresh_token', refresh_token: refreshToken });
  }

  /** AGENTS.md on `ref`: its text and blob sha, or null text when the file doesn't exist. */
  private async readAgents(token: string, base: string, ref: string): Promise<{ text: string | null; sha?: string }> {
    const file = await this.call(token, 'GET', `${base}/contents/AGENTS.md?ref=${seg(ref)}`);
    if (file.status === 200) return { text: Buffer.from(String(file.data.content ?? ''), 'base64').toString('utf8'), sha: String(file.data.sha) };
    if (file.status === 404) return { text: null };
    throw this.error(file, 'GET', `${base}/contents/AGENTS.md`);
  }

  async openAgentsPr(token: string, owner: string, repo: string, suggestion: { id: number; line: string }): Promise<AgentsPrResult> {
    const base = `/repos/${seg(owner)}/${seg(repo)}`;
    const info = await this.ok(token, 'GET', base);
    const defaultBranch = String(info.default_branch);
    const head = await this.ok(token, 'GET', `${base}/git/ref/heads/${refPath(defaultBranch)}`);
    const headSha = String(head.object.sha);

    const { text: current, sha: fileSha } = await this.readAgents(token, base, defaultBranch);
    const next = appendLineToText(current, suggestion.line);
    if (next === null) return { status: 'already-in-file' };

    const branch = agentsBranch(suggestion.line);
    const created = await this.call(token, 'POST', `${base}/git/refs`, { ref: `refs/heads/${branch}`, sha: headSha });
    let change: { text: string; sha?: string } | null = { text: next, ...(fileSha ? { sha: fileSha } : {}) };
    if (created.status === 422) {
      // The branch exists, left by a failed earlier attempt (or pushed to since). Never rewrite it: add the line on
      // top of what it has, or nothing if it has the line already.
      const onBranch = await this.readAgents(token, base, branch);
      const text = appendLineToText(onBranch.text, suggestion.line);
      change = text === null ? null : { text, ...(onBranch.sha ? { sha: onBranch.sha } : {}) };
    } else if (created.status < 200 || created.status > 299) {
      throw this.error(created, 'POST', `${base}/git/refs`);
    }
    if (change) {
      await this.ok(token, 'PUT', `${base}/contents/AGENTS.md`, {
        message: `AGENTS.md: add a line from askright team suggestions`,
        content: Buffer.from(change.text, 'utf8').toString('base64'),
        branch,
        ...(change.sha ? { sha: change.sha } : {}),
      });
    }
    const pr = await this.call(token, 'POST', `${base}/pulls`, {
      title: `AGENTS.md: ${truncate(suggestion.line, 60)}`,
      head: branch,
      base: defaultBranch,
      body: [
        'This pull request adds one line to `AGENTS.md`:',
        '',
        `> ${suggestion.line}`,
        '',
        'The line came from **askright team suggestions**: two or more developers of this repo had the same',
        'suggestion in their local askright, and a team member approved it on the team dashboard.',
        'Review it like any other change.',
      ].join('\n'),
    });
    if (pr.status === 422) {
      // The pull request from an earlier attempt is still open: it now has the updated branch.
      const open = (await this.ok(token, 'GET', `${base}/pulls?state=open&head=${seg(`${owner}:${branch}`)}`)) as Array<{ html_url: string }>;
      if (open[0]) return { status: 'pr-opened', url: String(open[0].html_url) };
    }
    if (pr.status < 200 || pr.status > 299) throw this.error(pr, 'POST', `${base}/pulls`);
    return { status: 'pr-opened', url: String(pr.data.html_url) };
  }
}
