import { HttpClient, HttpResourceRequest } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { DecideResult, DeleteResult } from '../api.types';
import { ConfigService } from './config.service';

export type QueryParams = Record<string, string | number | boolean | null | undefined>;

export const TOKEN_HEADER = 'X-Ngcoach-Token';

/**
 * The only place that knows how to reach the API: `${apiBase}/api/<path>`, plus the token header
 * when config.json has a token. Views read with `httpResource(() => api.request(...))` and write
 * through the methods below.
 */
@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ConfigService);

  url(path: string): string {
    const base = (this.config.config()?.apiBase ?? '').replace(/\/+$/, '');
    return `${base}/api/${path.replace(/^\/+/, '')}`;
  }

  headers(): Record<string, string> {
    const token = this.config.config()?.token;
    return token ? { [TOKEN_HEADER]: token } : {};
  }

  /** A request description for `httpResource`. */
  request(path: string, params: QueryParams = {}): HttpResourceRequest {
    return { url: this.url(path), params: cleanParams(params), headers: this.headers() };
  }

  get<T>(path: string, params: QueryParams = {}): Observable<T> {
    return this.http.get<T>(this.url(path), { params: cleanParams(params), headers: this.headers() });
  }

  deletePrompt(id: string): Observable<DeleteResult> {
    return this.http.delete<DeleteResult>(this.url(`prompts/${encodeURIComponent(id)}`), {
      headers: this.headers(),
    });
  }

  /** Approve writes the line to the repo's AGENTS.md. 409 if already decided, 404 if unknown. */
  decideSuggestion(id: number, decision: 'approve' | 'reject'): Observable<DecideResult> {
    return this.http.post<DecideResult>(this.url(`suggestions/${encodeURIComponent(String(id))}/${decision}`), null, {
      headers: this.headers(),
    });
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
