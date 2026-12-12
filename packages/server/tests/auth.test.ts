import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TokenCipher, sha256 } from '../src/crypto.js';
import { GitHubError } from '../src/github.js';
import { CLI, ORIGIN, SECRET, startApp, syncBody } from './helpers/harness.js';
import { testDb } from './helpers/pglite.js';

let db: Awaited<ReturnType<typeof testDb>>;
let app: Awaited<ReturnType<typeof startApp>>;
let now = new Date('2026-12-10T12:00:00Z');

beforeAll(async () => {
  db = await testDb();
});
afterAll(async () => {
  await app?.close();
  await db.close();
});
beforeEach(async () => {
  await app?.close();
  await db.reset();
  now = new Date('2026-12-10T12:00:00Z');
  app = await startApp(db, { now: () => now });
  const gh = app.github;
  gh.addUser('tok-alice', { login: 'alice', orgs: ['acme'], repos: { 'acme/web': true, 'acme/secret': false } });
  gh.addUser('tok-outsider', { login: 'mallory', orgs: [], repos: { 'acme/web': true } });
});

describe('public routes', () => {
  it('GET /healthz checks the database', async () => {
    expect(await app.request('GET', '/healthz')).toMatchObject({ status: 200, body: { ok: true } });
  });

  it('GET /api/v1/meta', async () => {
    const r = await app.request('GET', '/api/v1/meta');
    expect(r.body).toEqual({ version: '0.2.0', minCliVersion: '0.2.0', githubClientId: 'client-id', orgs: ['acme'], scopes: ['read:org', 'repo'] });
  });

  it('unknown paths are 404 with {error}', async () => {
    expect(await app.request('GET', '/nope')).toMatchObject({ status: 404, body: { error: 'Not found' } });
  });
});

describe('auth failures', () => {
  const overview = '/api/overview?repo=acme/web';

  it('401 without a token', async () => {
    const r = await app.request('GET', overview);
    expect(r.status).toBe(401);
    expect(r.body.error).toMatch(/Missing Authorization/);
  });

  it('401 for a malformed header', async () => {
    const r = await app.request('GET', overview, { headers: { authorization: 'Token abc' } });
    expect(r.status).toBe(401);
    expect(r.body.error).toMatch(/Malformed/);
  });

  it('401 for a GitHub token GitHub refuses', async () => {
    const r = await app.request('GET', overview, { token: 'tok-unknown' });
    expect(r.status).toBe(401);
    expect(r.body.error).toMatch(/invalid or expired/);
    expect(JSON.stringify(r.body)).not.toContain('tok-unknown');
  });

  it('401 for an unknown or expired session', async () => {
    expect((await app.request('GET', overview, { token: 'ngs_nope' })).body.error).toMatch(/Unknown session/);
    await db.query('INSERT INTO sessions VALUES ($1, $2, $3, $4, $5)', [sha256('ngs_old'), 'alice', new TokenCipher(SECRET).encrypt('tok-alice'), now.toISOString(), '2026-12-10T11:00:00Z']);
    const r = await app.request('GET', overview, { token: 'ngs_old' });
    expect(r.status).toBe(401);
    expect(r.body.error).toMatch(/expired/);
  });

  it('401 for a session encrypted with another secret', async () => {
    await db.query('INSERT INTO sessions (token_hash, login, github_token_enc, expires_at) VALUES ($1, $2, $3, $4)', [
      sha256('ngs_other'),
      'alice',
      new TokenCipher('y'.repeat(40)).encrypt('tok-alice'),
      '2026-12-10T20:00:00Z',
    ]);
    const r = await app.request('GET', overview, { token: 'ngs_other' });
    expect(r.status).toBe(401);
    expect(r.body.error).toMatch(/secret changed/);
  });

  it('403 for a user outside the orgs', async () => {
    const r = await app.request('GET', overview, { token: 'tok-outsider' });
    expect(r.status).toBe(403);
    expect(r.body.error).toMatch(/mallory is not an active member of acme/);
  });

  it('403 for a repo outside the orgs', async () => {
    const r = await app.request('GET', '/api/overview?repo=other/web', { token: 'tok-alice' });
    expect(r.status).toBe(403);
    expect(r.body.error).toMatch(/not owned by acme/);
  });

  it('403 without pull access', async () => {
    const r = await app.request('GET', '/api/overview?repo=acme/secret', { token: 'tok-alice' });
    expect(r.status).toBe(403);
    expect(r.body.error).toMatch(/alice has no access to acme\/secret/);
    expect((await app.request('GET', '/api/overview?repo=acme/unknown', { token: 'tok-alice' })).status).toBe(403);
  });

  it('400 for a missing or invalid repo', async () => {
    expect((await app.request('GET', '/api/overview', { token: 'tok-alice' })).status).toBe(400);
    expect((await app.request('GET', '/api/overview?repo=nope', { token: 'tok-alice' })).status).toBe(400);
  });

  it('accepts uppercase repo names', async () => {
    expect((await app.request('GET', '/api/overview?repo=Acme/Web', { token: 'tok-alice' })).status).toBe(200);
  });

  it('caches user, membership and access for 5 minutes', async () => {
    for (let i = 0; i < 3; i++) expect((await app.request('GET', overview, { token: 'tok-alice' })).status).toBe(200);
    expect(app.github.calls).toMatchObject({ getUser: 1, isOrgMember: 1, canPull: 1 });
    now = new Date(now.getTime() + 5 * 60_000);
    await app.request('GET', overview, { token: 'tok-alice' });
    expect(app.github.calls).toMatchObject({ getUser: 2, isOrgMember: 2, canPull: 2 });
  });

  it('a revoked membership takes effect after the cache expires', async () => {
    await app.request('GET', overview, { token: 'tok-alice' });
    app.github.users.get('tok-alice')!.orgs = [];
    expect((await app.request('GET', overview, { token: 'tok-alice' })).status).toBe(200);
    now = new Date(now.getTime() + 6 * 60_000);
    expect((await app.request('GET', overview, { token: 'tok-alice' })).status).toBe(403);
  });
});

describe('CORS', () => {
  it('answers preflight for allowed origins', async () => {
    const r = await app.request('OPTIONS', '/api/v1/sync', { headers: { origin: ORIGIN, 'access-control-request-method': 'POST' } });
    expect(r.status).toBe(204);
    expect(r.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(r.headers.get('access-control-allow-headers')).toBe('authorization, content-type, x-askright-version');
    expect(r.headers.get('access-control-allow-methods')).toContain('POST');
  });

  it('adds the origin to normal answers, including errors', async () => {
    const r = await app.request('GET', '/api/overview?repo=acme/web', { headers: { origin: ORIGIN } });
    expect(r.status).toBe(401);
    expect(r.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(r.headers.get('vary')).toBe('Origin');
  });

  it('refuses other origins without CORS headers', async () => {
    for (const method of ['OPTIONS', 'GET']) {
      const r = await app.request(method, '/api/v1/meta', { headers: { origin: 'https://evil.example.com' } });
      expect(r.status).toBe(403);
      expect(r.headers.get('access-control-allow-origin')).toBeNull();
    }
  });

  it('requests without Origin (the CLI) get no CORS headers', async () => {
    const r = await app.request('GET', '/api/v1/meta');
    expect(r.status).toBe(200);
    expect(r.headers.get('access-control-allow-origin')).toBeNull();
  });
});

describe('version check on sync', () => {
  it.each([
    [{}, /needs the X-Askright-Version header/],
    [{ 'x-askright-version': 'banana' }, /needs the X-Askright-Version header/],
    [{ 'x-askright-version': '0.1.9' }, /askright 0.1.9 is too old/],
  ])('426 for %o', async (headers, message) => {
    const r = await app.request('POST', '/api/v1/sync', { token: 'tok-alice', headers, body: syncBody() });
    expect(r.status).toBe(426);
    expect(r.body.minCliVersion).toBe('0.2.0');
    expect(r.body.error).toMatch(message);
    expect(r.body.error).toContain('0.2.0');
  });

  it('accepts the minimum and newer', async () => {
    expect((await app.request('POST', '/api/v1/sync', { token: 'tok-alice', headers: CLI, body: syncBody() })).status).toBe(200);
    expect((await app.request('POST', '/api/v1/sync', { token: 'tok-alice', headers: { 'x-askright-version': '1.0.0' }, body: syncBody() })).status).toBe(200);
  });
});

describe('dashboard sessions', () => {
  const callback = `${ORIGIN}/auth/callback`;

  it('exchanges a code for an 8h session and serves requests with it', async () => {
    app.github.codes.set('code-1', { accessToken: 'tok-alice' });
    const r = await app.request('POST', '/api/v1/auth/exchange', { body: { code: 'code-1', redirectUri: callback } });
    expect(r.status).toBe(200);
    expect(r.body.login).toBe('alice');
    expect(r.body.token).toMatch(/^ngs_/);
    expect(r.body.expiresAt).toBe('2026-12-10T20:00:00.000Z');
    const [row] = await db.query<{ github_token_enc: string; login: string }>('SELECT * FROM sessions');
    expect(row!.github_token_enc).not.toContain('tok-alice');
    expect(new TokenCipher(SECRET).decrypt(row!.github_token_enc)).toBe('tok-alice');
    expect(await db.query('SELECT 1 FROM sessions WHERE token_hash = $1', [r.body.token])).toEqual([]);
    expect((await app.request('GET', '/api/overview?repo=acme/web', { token: r.body.token })).status).toBe(200);

    expect((await app.request('DELETE', '/api/v1/auth/session', { token: r.body.token })).status).toBe(204);
    expect((await app.request('DELETE', '/api/v1/auth/session', { token: r.body.token })).status).toBe(204);
    expect((await app.request('GET', '/api/overview?repo=acme/web', { token: r.body.token })).status).toBe(401);
  });

  it('uses the GitHub token expiry when it is sooner', async () => {
    app.github.codes.set('code-2', { accessToken: 'tok-alice', expiresAt: '2026-12-10T13:00:00.000Z' });
    const r = await app.request('POST', '/api/v1/auth/exchange', { body: { code: 'code-2', redirectUri: callback } });
    expect(r.body.expiresAt).toBe('2026-12-10T13:00:00.000Z');
    now = new Date('2026-12-10T13:00:01Z');
    expect((await app.request('GET', '/api/overview?repo=acme/web', { token: r.body.token })).status).toBe(401);
  });

  it('refuses redirect URIs from other origins or with a fragment', async () => {
    app.github.codes.set('code-3', { accessToken: 'tok-alice' });
    const other = await app.request('POST', '/api/v1/auth/exchange', { body: { code: 'code-3', redirectUri: 'https://evil.example.com/auth/callback' } });
    expect(other.status).toBe(400);
    expect(other.body.error).toMatch(/not in ASKRIGHT_ALLOWED_ORIGINS/);
    const frag = await app.request('POST', '/api/v1/auth/exchange', { body: { code: 'code-3', redirectUri: `${callback}#x` } });
    expect(frag.status).toBe(400);
    expect((await app.request('POST', '/api/v1/auth/exchange', { body: { code: 'code-3' } })).status).toBe(400);
    expect(app.github.calls.exchangeCode).toBeUndefined();
  });

  it('refuses bad codes and non-members', async () => {
    expect((await app.request('POST', '/api/v1/auth/exchange', { body: { code: 'bad', redirectUri: callback } })).status).toBe(401);
    app.github.codes.set('code-4', { accessToken: 'tok-outsider' });
    expect((await app.request('POST', '/api/v1/auth/exchange', { body: { code: 'code-4', redirectUri: callback } })).status).toBe(403);
    expect(await db.query('SELECT 1 FROM sessions')).toEqual([]);
  });

  it('502 when GitHub is unreachable', async () => {
    app.github.exchangeCode = async () => {
      throw new GitHubError(0, 'GitHub is unreachable: ECONNREFUSED');
    };
    const r = await app.request('POST', '/api/v1/auth/exchange', { body: { code: 'c', redirectUri: callback } });
    expect(r.status).toBe(502);
    expect(r.body.error).toMatch(/unreachable/);
  });

  it('refuses invalid JSON and bodies over 5 MB', async () => {
    expect((await app.request('POST', '/api/v1/auth/exchange', { raw: '{nope' })).status).toBe(400);
    const big = await app.request('POST', '/api/v1/sync', { token: 'tok-alice', headers: CLI, raw: JSON.stringify({ pad: 'x'.repeat(5 * 1024 * 1024) }) });
    expect(big.status).toBe(413);
  });

  it('sign-out needs a session token', async () => {
    expect((await app.request('DELETE', '/api/v1/auth/session', { token: 'tok-alice' })).status).toBe(400);
    expect((await app.request('DELETE', '/api/v1/auth/session')).status).toBe(401);
  });
});

describe('POST /api/v1/auth/refresh', () => {
  it('returns new GitHub tokens', async () => {
    app.github.refreshTokens.set('ghr_1', { accessToken: 'ghu_2', refreshToken: 'ghr_2', expiresAt: '2026-12-10T20:00:00.000Z' });
    const r = await app.request('POST', '/api/v1/auth/refresh', { body: { refreshToken: 'ghr_1' } });
    expect(r).toMatchObject({ status: 200, body: { accessToken: 'ghu_2', refreshToken: 'ghr_2', expiresAt: '2026-12-10T20:00:00.000Z' } });
  });

  it('401 for a bad refresh token, 400 without one', async () => {
    expect((await app.request('POST', '/api/v1/auth/refresh', { body: { refreshToken: 'nope' } })).status).toBe(401);
    expect((await app.request('POST', '/api/v1/auth/refresh', { body: {} })).status).toBe(400);
  });
});

describe('GET /api/v1/names', () => {
  it('returns org member names, cached for an hour', async () => {
    app.github.members.set('acme', ['alice', 'Alice Doe', 'bob']);
    const r = await app.request('GET', '/api/v1/names?repo=acme/web', { token: 'tok-alice' });
    expect(r.body).toEqual({ names: ['alice', 'Alice Doe', 'bob'] });
    await app.request('GET', '/api/v1/names?repo=acme/web', { token: 'tok-alice' });
    expect(app.github.calls.orgMemberNames).toBe(1);
    expect((await app.request('GET', '/api/v1/names?repo=acme/secret', { token: 'tok-alice' })).status).toBe(403);
  });
});
