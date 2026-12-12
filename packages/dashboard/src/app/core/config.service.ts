import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { DashboardConfig } from '../api.types';
import { CONFIG_URL } from './config-url';

/** Loads `config.json` (served next to index.html) once, before the app starts. */
@Injectable({ providedIn: 'root' })
export class ConfigService {
  private readonly http = inject(HttpClient);

  readonly config = signal<DashboardConfig | null>(null);
  readonly error = signal<string | null>(null);
  /** Team mode: GitHub sign-in, repo picker, no deletes. */
  readonly isTeam = computed(() => this.config()?.mode === 'team');

  async load(): Promise<void> {
    try {
      // Revalidate every time: the file changes at deploy time (static hosts, the Docker image), not at build time.
      const raw = await firstValueFrom(this.http.get<unknown>(CONFIG_URL, { headers: { 'cache-control': 'no-cache' } }));
      const config = parseConfig(raw, window.location.origin);
      // `askright dashboard` never serves its token; it is in the link it prints (/#token=...).
      const token = config.mode === 'local' && !config.token ? takeLinkToken(window.location, window.history, window.localStorage) : null;
      this.config.set(token ? { ...config, token } : config);
      this.error.set(null);
    } catch (err) {
      this.error.set(err instanceof ConfigError ? err.message : 'Could not load config.json.');
    }
  }
}

class ConfigError extends Error {}

export const TOKEN_STORAGE_KEY = 'askright-dashboard-token';

/**
 * The local token from `#token=...` in the address, remembered for other tabs and reloads, and removed from
 * the address bar. Falls back to the remembered one. A token from an earlier run fails with 401, and the
 * views then say to run `askright dashboard` again.
 */
export function takeLinkToken(
  location: Pick<Location, 'hash' | 'pathname' | 'search'>,
  history: Pick<History, 'replaceState' | 'state'>,
  storage: Pick<Storage, 'getItem' | 'setItem'>,
): string | null {
  const fromLink = /^#token=([A-Za-z0-9_-]+)$/.exec(location.hash)?.[1];
  if (fromLink) {
    storage.setItem(TOKEN_STORAGE_KEY, fromLink);
    history.replaceState(history.state, '', location.pathname + location.search);
    return fromLink;
  }
  return storage.getItem(TOKEN_STORAGE_KEY);
}

function safeTeamApiBase(apiBase: string): boolean {
  try {
    const u = new URL(apiBase);
    return u.protocol === 'https:' || (u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname));
  } catch {
    return false;
  }
}

/** `pageOrigin`: where the dashboard is served; an empty apiBase sends API calls (and the team session) there. */
export function parseConfig(raw: unknown, pageOrigin = ''): DashboardConfig {
  if (!raw || typeof raw !== 'object') throw new ConfigError('config.json is not a JSON object.');
  const { mode, apiBase, token } = raw as Record<string, unknown>;
  if (mode !== 'local' && mode !== 'team') throw new ConfigError('config.json: mode must be "local" or "team".');
  if (typeof apiBase !== 'string') throw new ConfigError('config.json: apiBase must be a string.');
  if (token !== undefined && typeof token !== 'string') throw new ConfigError('config.json: token must be a string.');
  // Team mode sends the GitHub sign-in session to apiBase: only over HTTPS, or to a server on this computer.
  if (mode === 'team' && apiBase !== '' && !safeTeamApiBase(apiBase)) {
    throw new ConfigError('config.json: apiBase must be an https:// URL (or http://127.0.0.1 / http://localhost for development).');
  }
  if (mode === 'team' && apiBase === '' && pageOrigin && !safeTeamApiBase(pageOrigin)) {
    throw new ConfigError('The team dashboard must be served over https:// (or from http://127.0.0.1 / http://localhost for development).');
  }
  return token ? { mode, apiBase, token } : { mode, apiBase };
}
