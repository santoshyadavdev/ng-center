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
      this.config.set(parseConfig(raw));
      this.error.set(null);
    } catch (err) {
      this.error.set(err instanceof ConfigError ? err.message : 'Could not load config.json.');
    }
  }
}

class ConfigError extends Error {}

export function parseConfig(raw: unknown): DashboardConfig {
  if (!raw || typeof raw !== 'object') throw new ConfigError('config.json is not a JSON object.');
  const { mode, apiBase, token } = raw as Record<string, unknown>;
  if (mode !== 'local' && mode !== 'team') throw new ConfigError('config.json: mode must be "local" or "team".');
  if (typeof apiBase !== 'string') throw new ConfigError('config.json: apiBase must be a string.');
  if (token !== undefined && typeof token !== 'string') throw new ConfigError('config.json: token must be a string.');
  return token ? { mode, apiBase, token } : { mode, apiBase };
}
