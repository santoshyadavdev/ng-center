import { appendLineToText } from 'askright/team';
import { GitHubError, type AgentsPrResult, type GitHubClient, type GitHubUser, type OAuthTokens } from '../../src/github.js';

export interface FakeUser {
  login: string;
  id: number;
  /** Orgs with an active membership. */
  orgs: string[];
  /** "owner/name" → permissions.pull */
  repos: Record<string, boolean>;
}

/** In-memory GitHub. Tokens map to users; counts calls so tests can check caching. */
export class FakeGitHub implements GitHubClient {
  users = new Map<string, FakeUser>();
  codes = new Map<string, OAuthTokens>();
  refreshTokens = new Map<string, OAuthTokens>();
  members = new Map<string, string[]>();
  /** "owner/name" → AGENTS.md text (missing = no file). */
  files = new Map<string, string>();
  prs: Array<{ repo: string; token: string; id: number; line: string; text: string }> = [];
  prFailure: GitHubError | null = null;
  calls: Record<string, number> = {};

  private count(name: string) {
    this.calls[name] = (this.calls[name] ?? 0) + 1;
  }

  addUser(token: string, user: Partial<FakeUser> & { login: string }): FakeUser {
    const full = { id: this.users.size + 1, orgs: [], repos: {}, ...user };
    this.users.set(token, full);
    return full;
  }

  private user(token: string): FakeUser {
    const u = this.users.get(token);
    if (!u) throw new GitHubError(401, 'GitHub GET /user failed (401): Bad credentials');
    return u;
  }

  async getUser(token: string): Promise<GitHubUser> {
    this.count('getUser');
    const u = this.user(token);
    return { login: u.login, id: u.id };
  }

  async isOrgMember(token: string, org: string): Promise<boolean> {
    this.count('isOrgMember');
    return this.user(token).orgs.includes(org);
  }

  async canPull(token: string, owner: string, repo: string): Promise<boolean> {
    this.count('canPull');
    return this.user(token).repos[`${owner}/${repo}`] === true;
  }

  async orgMemberNames(token: string, org: string, max: number): Promise<string[]> {
    this.count('orgMemberNames');
    this.user(token);
    return (this.members.get(org) ?? []).slice(0, max);
  }

  async exchangeCode(code: string): Promise<OAuthTokens> {
    this.count('exchangeCode');
    const t = this.codes.get(code);
    if (!t) throw new GitHubError(401, 'GitHub sign-in failed: The code passed is incorrect or expired.');
    return t;
  }

  async refresh(refreshToken: string): Promise<OAuthTokens> {
    this.count('refresh');
    const t = this.refreshTokens.get(refreshToken);
    if (!t) throw new GitHubError(401, 'GitHub sign-in failed: bad_refresh_token');
    return t;
  }

  async openAgentsPr(token: string, owner: string, repo: string, s: { id: number; line: string }): Promise<AgentsPrResult> {
    this.count('openAgentsPr');
    this.user(token);
    if (this.prFailure) throw this.prFailure;
    const slug = `${owner}/${repo}`;
    const next = appendLineToText(this.files.get(slug) ?? null, s.line);
    if (next === null) return { status: 'already-in-file' };
    this.prs.push({ repo: slug, token, id: s.id, line: s.line, text: next });
    return { status: 'pr-opened', url: `https://github.com/${slug}/pull/${this.prs.length}` };
  }
}
