import { HttpClient, HttpResourceRequest } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { AuthExchangeRequest, AuthSession, DecideResult, DeleteResult, TeamDecideResult } from '../api.types';
import { ConfigService } from './config.service';
import { TeamService } from './team.service';

export type QueryParams = Record<string, string | number | boolean | null | undefined>;

export const TOKEN_HEADER = 'X-Askright-Token';
export const AUTH_HEADER = 'Authorization';

/**
 * The only place that knows how to reach the API: `${apiBase}/api/<path>`, plus the token header
 * when config.json has a token. Views read with `httpResource(() => api.request(...))` and write
 * through the methods below.
 *
 * Team mode: no config token; instead `Authorization: Bearer <session token>` and `?repo=owner/name`
 * on every /api call. `request()` returns undefined until a repo is picked, so resources wait.
 * The team-only routes under /api/v1/ (meta, auth, repos) carry no repo.
 */
@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ConfigService);
  private readonly team = inject(TeamService);

  url(path: string): string {
    const base = (this.config.config()?.apiBase ?? '').replace(/\/+$/, '');
    return `${base}/api/${path.replace(/^\/+/, '')}`;
  }

  headers(): Record<string, string> {
    if (this.config.isTeam()) {
      const session = this.team.token();
      return session ? { [AUTH_HEADER]: `Bearer ${session}` } : {};
    }
    const token = this.config.config()?.token;
    return token ? { [TOKEN_HEADER]: token } : {};
  }

  /** Team mode: the picked repo as `{ repo }`; local mode: nothing. */
  private repoParams(): QueryParams {
    return this.config.isTeam() ? { repo: this.team.repo() } : {};
  }

  /** A request description for `httpResource`; undefined in team mode while no repo is picked. */
  request(path: string, params: QueryParams = {}): HttpResourceRequest | undefined {
    if (this.config.isTeam() && !this.team.repo()) return undefined;
    return { url: this.url(path), params: cleanParams({ ...params, ...this.repoParams() }), headers: this.headers() };
  }

  get<T>(path: string, params: QueryParams = {}): Observable<T> {
    return this.http.get<T>(this.url(path), { params: cleanParams({ ...params, ...this.repoParams() }), headers: this.headers() });
  }

  /** Team mode: GET /api/v1/<path> for `httpResource` (meta, repos). No repo param. */
  v1Request(path: 'meta' | 'repos'): HttpResourceRequest {
    return { url: this.url(`v1/${path}`), headers: path === 'meta' ? {} : this.headers() };
  }

  /** Team mode: trade the GitHub `code` for a dashboard session. No auth header. */
  exchangeCode(body: AuthExchangeRequest): Observable<AuthSession> {
    return this.http.post<AuthSession>(this.url('v1/auth/exchange'), body);
  }

  /** Team mode: end the dashboard session on the server. */
  endSession(): Observable<unknown> {
    return this.http.delete(this.url('v1/auth/session'), { headers: this.headers() });
  }

  deletePrompt(id: string): Observable<DeleteResult> {
    return this.http.delete<DeleteResult>(this.url(`prompts/${encodeURIComponent(id)}`), {
      headers: this.headers(),
    });
  }

  /**
   * Local: approve writes the line to the repo's AGENTS.md. Team: approve opens a pull request as the
   * signed-in user (TeamDecideResult). 409 if already decided, 404 if unknown.
   */
  decideSuggestion(id: number, decision: 'approve' | 'reject'): Observable<DecideResult | TeamDecideResult> {
    return this.http.post<DecideResult | TeamDecideResult>(
      this.url(`suggestions/${encodeURIComponent(String(id))}/${decision}`),
      null,
      { params: cleanParams(this.repoParams()), headers: this.headers() },
    );
  }

  deleteAllPrompts(): Observable<DeleteResult> {
    return this.http.delete<DeleteResult>(this.url('prompts'), {
      params: { all: 1 },
      headers: this.headers(),
    });
  }
}

/** Drops undefined, null and '' so optional filters don't reach the server as empty values. */
export function cleanParams(params: QueryParams): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') out[key] = value;
  }
  return out;
}
