import type { Fetch } from './client.js';

/** GitHub OAuth device flow (docs.github.com, "Authorizing OAuth apps"). No client secret is involved. */
export interface DeviceCode {
  device_code: string;
  user_code: string;
  verification_uri: string;
  expires_in: number;
  interval: number;
}

export interface DeviceToken {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: string;
}

const post = async (fetchImpl: Fetch, url: string, params: Record<string, string>) => {
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(),
  });
  return (await res.json()) as Record<string, unknown>;
};

export async function requestDeviceCode(fetchImpl: Fetch, clientId: string, scopes: string[]): Promise<DeviceCode> {
  const data = await post(fetchImpl, 'https://github.com/login/device/code', { client_id: clientId, scope: scopes.join(' ') });
  if (typeof data.device_code !== 'string') {
    throw new Error(data.error === 'device_flow_disabled' ? 'Device sign-in is turned off for this GitHub app. Ask whoever runs the team server to enable Device Flow in the GitHub OAuth app settings.' : `GitHub refused the sign-in request (${String(data.error ?? 'unknown error')}).`);
  }
  return data as unknown as DeviceCode;
}

/** Poll until the developer approves in the browser. `sleep` is injectable for tests. */
export async function pollDeviceToken(
  fetchImpl: Fetch,
  clientId: string,
  code: DeviceCode,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  now: () => number = Date.now,
): Promise<DeviceToken> {
  let interval = Math.max(code.interval, 1) * 1000;
  const deadline = now() + code.expires_in * 1000;
  while (now() < deadline) {
    await sleep(interval);
    const data = await post(fetchImpl, 'https://github.com/login/oauth/access_token', {
      client_id: clientId,
      device_code: code.device_code,
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    });
    if (typeof data.access_token === 'string') {
      return {
        accessToken: data.access_token,
        ...(typeof data.refresh_token === 'string' ? { refreshToken: data.refresh_token } : {}),
        ...(typeof data.expires_in === 'number' ? { expiresAt: new Date(now() + data.expires_in * 1000).toISOString() } : {}),
      };
    }
    switch (data.error) {
      case 'authorization_pending':
        continue;
      case 'slow_down':
        interval = (typeof data.interval === 'number' ? data.interval * 1000 : interval) + 5000;
        continue;
      case 'access_denied':
        throw new Error('Sign-in was cancelled in the browser.');
      case 'expired_token':
      case 'token_expired':
        throw new Error('The sign-in code expired. Run `askright login` again.');
      default:
        throw new Error(`GitHub sign-in failed (${String(data.error ?? 'unknown error')}).`);
    }
  }
  throw new Error('The sign-in code expired. Run `askright login` again.');
}

export async function githubLogin(fetchImpl: Fetch, token: string): Promise<string> {
  const res = await fetchImpl('https://api.github.com/user', { headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`GitHub did not accept the new token (${res.status}).`);
  return ((await res.json()) as { login: string }).login;
}
