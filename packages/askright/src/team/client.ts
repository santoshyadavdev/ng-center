import type {
  ApiErrorBody,
  GitHubTokens,
  NamesResponse,
  ServerMeta,
  SyncRequest,
  SyncResponse,
  TeamDecideResult,
} from './protocol.js';
import { VERSION_HEADER } from './protocol.js';
import type { Suggestions } from '../dashboard/api.js';

export type Fetch = typeof fetch;

export class TeamError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly minCliVersion?: string,
  ) {
    super(message);
  }
}

/** HTTP client for the team server (spec §8). */
export class TeamClient {
  constructor(
    readonly server: string,
    readonly version: string,
    private readonly fetchImpl: Fetch = fetch,
  ) {}

  private async call<T>(method: string, path: string, opts: { token?: string; body?: unknown } = {}): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.server}${path}`, {
        method,
        headers: {
          accept: 'application/json',
          [VERSION_HEADER]: this.version,
          ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
          ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
        signal: AbortSignal.timeout(30_000),
      });
    } catch (err) {
      throw new TeamError(0, `Could not reach the team server at ${this.server} (${(err as Error).message}).`);
    }
    const text = await res.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      // not JSON
    }
    if (!res.ok) {
      const body = (data ?? {}) as Partial<ApiErrorBody>;
      if (res.status === 426)
        throw new TeamError(426, `The team server needs askright ${body.minCliVersion ?? 'a newer version'} or later (you have ${this.version}). Update askright.`, body.minCliVersion);
      throw new TeamError(res.status, body.error ?? `The team server answered ${res.status}.`);
    }
    return data as T;
  }

  meta = () => this.call<ServerMeta>('GET', '/api/v1/meta');
  sync = (token: string, body: SyncRequest) => this.call<SyncResponse>('POST', '/api/v1/sync', { token, body });
  names = (token: string, repo: string) => this.call<NamesResponse>('GET', `/api/v1/names?repo=${encodeURIComponent(repo)}`, { token });
  refresh = (refreshToken: string) => this.call<GitHubTokens>('POST', '/api/v1/auth/refresh', { body: { refreshToken } });
  suggestions = (token: string, repo: string) => this.call<Suggestions>('GET', `/api/suggestions?repo=${encodeURIComponent(repo)}`, { token });
  decide = (token: string, repo: string, id: number, action: 'approve' | 'reject') =>
    this.call<TeamDecideResult>('POST', `/api/suggestions/${id}/${action}?repo=${encodeURIComponent(repo)}`, { token });
}
