import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { askrightHome } from '../config/paths.js';
import type { Env } from '../cli/shared.js';

/** GitHub sign-in for one team server, from `askright login`. */
export interface Credential {
  login: string;
  accessToken: string;
  refreshToken?: string;
  expiresAt?: string;
}

export const credentialsPath = (env: Env) => join(askrightHome(env), 'credentials.json');

function readAll(env: Env): Record<string, Credential> {
  const file = credentialsPath(env);
  if (!existsSync(file)) return {};
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as { servers?: Record<string, Credential> };
    return raw.servers ?? {};
  } catch {
    return {};
  }
}

export function readCredential(env: Env, server: string): Credential | null {
  return readAll(env)[server] ?? null;
}

/** Store (or with null, remove) the credential for a server. The file is readable by this user only. */
export function writeCredential(env: Env, server: string, cred: Credential | null): void {
  const servers = readAll(env);
  if (cred) servers[server] = cred;
  else delete servers[server];
  mkdirSync(askrightHome(env), { recursive: true });
  const file = credentialsPath(env);
  writeFileSync(file, `${JSON.stringify({ servers }, null, 2)}\n`, { mode: 0o600 });
  chmodSync(file, 0o600);
}
