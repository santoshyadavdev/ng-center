import { describe, expect, it } from 'vitest';
import { FetchGitHub, GitHubError, agentsBranch } from '../src/github.js';

type Handler = (method: string, url: URL, body: any, headers: Record<string, string>) => { status: number; body?: unknown };

function fakeFetch(handler: Handler) {
  const seen: Array<{ method: string; path: string; body: any; headers: Record<string, string> }> = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const headers = Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    seen.push({ method: init?.method ?? 'GET', path: url.pathname + url.search, body, headers });
    const r = handler(init?.method ?? 'GET', url, body, headers);
    return new Response(r.body === undefined ? '' : JSON.stringify(r.body), { status: r.status });
  }) as typeof fetch;
  return { fn, seen };
}

const client = (handler: Handler, now = new Date('2026-12-10T00:00:00Z')) => {
  const f = fakeFetch(handler);
  return { gh: new FetchGitHub({ clientId: 'cid', clientSecret: 'csecret', fetch: f.fn, now: () => now }), seen: f.seen };
};

describe('agentsBranch', () => {
  it('names the branch after the line, so a reused suggestion id never picks up another line\'s branch', () => {
    expect(agentsBranch('Run tests')).toMatch(/^askright\/agents-md-[0-9a-f]{16}$/);
    expect(agentsBranch(' Run tests ')).toBe(agentsBranch('Run tests'));
    expect(agentsBranch('Run lint')).not.toBe(agentsBranch('Run tests'));
  });
});

describe('FetchGitHub', () => {
  it('sends the GitHub headers and reads the user', async () => {
    const { gh, seen } = client(() => ({ status: 200, body: { login: 'alice', id: 7 } }));
    expect(await gh.getUser('tok')).toEqual({ login: 'alice', id: 7 });
    expect(seen[0]!.headers).toMatchObject({ accept: 'application/vnd.github+json', authorization: 'Bearer tok' });
  });

  it('maps a bad token to GitHubError 401 without the token in the message', async () => {
    const { gh } = client(() => ({ status: 401, body: { message: 'Bad credentials' } }));
    const err = await gh.getUser('secret-token').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GitHubError);
    expect((err as GitHubError).status).toBe(401);
    expect((err as GitHubError).message).not.toContain('secret-token');
  });

  it('checks membership: active, pending and 404', async () => {
    const { gh } = client((_m, url) => {
      if (url.pathname.endsWith('/acme')) return { status: 200, body: { state: 'active' } };
      if (url.pathname.endsWith('/pending')) return { status: 200, body: { state: 'pending' } };
      return { status: 404, body: { message: 'Not Found' } };
    });
    expect(await gh.isOrgMember('t', 'acme')).toBe(true);
    expect(await gh.isOrgMember('t', 'pending')).toBe(false);
    expect(await gh.isOrgMember('t', 'other')).toBe(false);
  });

  it('checks repo access through permissions.pull', async () => {
    const { gh } = client((_m, url) =>
      url.pathname === '/repos/acme/web' ? { status: 200, body: { permissions: { pull: true } } } : { status: 404, body: {} },
    );
    expect(await gh.canPull('t', 'acme', 'web')).toBe(true);
    expect(await gh.canPull('t', 'acme', 'secret')).toBe(false);
  });

  it('pages org members, caps them, and adds display names', async () => {
    const { gh, seen } = client((_m, url) => {
      if (url.pathname === '/orgs/acme/members') {
        const page = Number(url.searchParams.get('page'));
        expect(url.searchParams.get('per_page')).toBe('100');
        return { status: 200, body: Array.from({ length: page < 3 ? 100 : 20 }, (_, i) => ({ login: `u${page}-${i}` })) };
      }
      const login = url.pathname.split('/').pop()!;
      return { status: 200, body: { login, name: login === 'u1-0' ? 'Ada Lovelace' : null } };
    });
    const all = await gh.orgMemberNames('t', 'acme', 500);
    expect(all).toHaveLength(221);
    expect(all).toContain('Ada Lovelace');
    const capped = await gh.orgMemberNames('t', 'acme', 150);
    expect(capped).toHaveLength(151);
    expect(seen.filter((s) => s.path.startsWith('/orgs/')).length).toBe(3 + 2);
  });

  it('exchanges a code with Accept: application/json and honours expires_in', async () => {
    const { gh, seen } = client(() => ({ status: 200, body: { access_token: 'ghu_x', refresh_token: 'ghr_y', expires_in: 28800 } }));
    expect(await gh.exchangeCode('code1', 'https://team.example.com/auth/callback')).toEqual({
      accessToken: 'ghu_x',
      refreshToken: 'ghr_y',
      expiresAt: '2026-12-10T08:00:00.000Z',
    });
    expect(seen[0]!.path).toBe('/login/oauth/access_token');
    expect(seen[0]!.headers.accept).toBe('application/json');
    expect(seen[0]!.body).toEqual({ client_id: 'cid', client_secret: 'csecret', code: 'code1', redirect_uri: 'https://team.example.com/auth/callback' });
  });

  it('refreshes with grant_type=refresh_token and reports GitHub errors', async () => {
    const { gh, seen } = client((_m, _u, body) =>
      body.refresh_token === 'good' ? { status: 200, body: { access_token: 'ghu_new' } } : { status: 200, body: { error: 'bad_refresh_token', error_description: 'The refresh token is invalid.' } },
    );
    expect(await gh.refresh('good')).toEqual({ accessToken: 'ghu_new' });
    expect(seen[0]!.body).toMatchObject({ grant_type: 'refresh_token', refresh_token: 'good', client_secret: 'csecret' });
    await expect(gh.refresh('bad')).rejects.toMatchObject({ status: 401, message: expect.stringContaining('The refresh token is invalid.') });
  });

  describe('openAgentsPr', () => {
    const repoHandler = (agents: string | null): Handler => (method, url, body) => {
      const p = url.pathname;
      if (method === 'GET' && p === '/repos/acme/web') return { status: 200, body: { default_branch: 'main' } };
      if (method === 'GET' && p === '/repos/acme/web/git/ref/heads/main') return { status: 200, body: { object: { sha: 'head123' } } };
      if (method === 'GET' && p === '/repos/acme/web/contents/AGENTS.md')
        return agents === null ? { status: 404, body: {} } : { status: 200, body: { sha: 'file456', content: Buffer.from(agents).toString('base64').replace(/(.{20})/g, '$1\n') } };
      if (method === 'POST' && p === '/repos/acme/web/git/refs') return { status: 201, body: { ref: body.ref } };
      if (method === 'PUT' && p === '/repos/acme/web/contents/AGENTS.md') return { status: 200, body: {} };
      if (method === 'POST' && p === '/repos/acme/web/pulls') return { status: 201, body: { html_url: 'https://github.com/acme/web/pull/9' } };
      return { status: 500, body: { message: `unexpected ${method} ${p}` } };
    };

    it('creates a branch, updates AGENTS.md and opens the PR', async () => {
      const { gh, seen } = client(repoHandler('# AGENTS.md\n\nBe nice.\n'));
      const line = 'Use signals for component state instead of BehaviorSubject in every new standalone component';
      expect(await gh.openAgentsPr('t', 'acme', 'web', { id: 12, line })).toEqual({ status: 'pr-opened', url: 'https://github.com/acme/web/pull/9' });
      const steps = seen.map((s) => `${s.method} ${s.path}`);
      expect(steps).toEqual([
        'GET /repos/acme/web',
        'GET /repos/acme/web/git/ref/heads/main',
        'GET /repos/acme/web/contents/AGENTS.md?ref=main',
        'POST /repos/acme/web/git/refs',
        'PUT /repos/acme/web/contents/AGENTS.md',
        'POST /repos/acme/web/pulls',
      ]);
      expect(seen[3]!.body).toEqual({ ref: `refs/heads/${agentsBranch(line)}`, sha: 'head123' });
      const put = seen[4]!.body;
      expect(put).toMatchObject({ branch: agentsBranch(line), sha: 'file456' });
      expect(Buffer.from(put.content, 'base64').toString()).toBe(`# AGENTS.md\n\nBe nice.\n\n## Learned from askright\n\n- ${line}\n`);
      const pr = seen[5]!.body;
      expect(pr.head).toBe(agentsBranch(line));
      expect(pr.base).toBe('main');
      expect(pr.title.startsWith('AGENTS.md: Use signals')).toBe(true);
      expect(pr.title.length).toBeLessThanOrEqual('AGENTS.md: '.length + 60);
      expect(pr.body).toContain('askright team suggestions');
    });

    it('creates AGENTS.md when the repo has none (no sha)', async () => {
      const { gh, seen } = client(repoHandler(null));
      await gh.openAgentsPr('t', 'acme', 'web', { id: 1, line: 'Run tests' });
      const put = seen.find((s) => s.method === 'PUT')!.body;
      expect(put.sha).toBeUndefined();
      expect(Buffer.from(put.content, 'base64').toString()).toContain('- Run tests');
    });

    it('stops when the line is already in the file', async () => {
      const { gh, seen } = client(repoHandler('# AGENTS.md\n\n- run TESTS\n'));
      expect(await gh.openAgentsPr('t', 'acme', 'web', { id: 1, line: 'Run tests' })).toEqual({ status: 'already-in-file' });
      expect(seen.some((s) => s.method !== 'GET')).toBe(false);
    });

    it('throws GitHubError when a step fails', async () => {
      const { gh } = client((m, url, b) => (m === 'PUT' ? { status: 409, body: { message: 'is at abc but expected def' } } : repoHandler(null)(m, url, b, {})));
      await expect(gh.openAgentsPr('t', 'acme', 'web', { id: 1, line: 'x' })).rejects.toMatchObject({ status: 409, message: expect.stringContaining('expected def') });
    });

    it('a retry reuses the branch and the pull request a failed attempt left behind, without rewriting the branch', async () => {
      const { gh, seen } = client((m, url, b) => {
        if (m === 'POST' && url.pathname.endsWith('/git/refs')) return { status: 422, body: { message: 'Reference already exists' } };
        if (m === 'GET' && url.pathname.endsWith('/contents/AGENTS.md') && url.searchParams.get('ref') === agentsBranch('x'))
          return { status: 200, body: { sha: 'branch789', content: Buffer.from('# AGENTS.md\n\n- A maintainer line\n').toString('base64') } };
        if (m === 'POST' && url.pathname.endsWith('/pulls')) return { status: 422, body: { message: 'A pull request already exists' } };
        if (m === 'GET' && url.pathname.endsWith('/pulls')) return { status: 200, body: [{ html_url: 'https://github.com/acme/web/pull/7' }] };
        return repoHandler(null)(m, url, b, {});
      });
      expect(await gh.openAgentsPr('t', 'acme', 'web', { id: 3, line: 'x' })).toEqual({ status: 'pr-opened', url: 'https://github.com/acme/web/pull/7' });
      expect(seen.some((s) => s.method === 'PATCH')).toBe(false);
      // The line goes on top of what the branch already has.
      const put = seen.find((s) => s.method === 'PUT')!.body;
      expect(put).toMatchObject({ branch: agentsBranch('x'), sha: 'branch789' });
      expect(Buffer.from(put.content, 'base64').toString()).toBe('# AGENTS.md\n\n- A maintainer line\n\n## Learned from askright\n\n- x\n');
      expect(seen.at(-1)!.path).toBe(`/repos/acme/web/pulls?state=open&head=acme%3A${encodeURIComponent(agentsBranch('x'))}`);
    });
  });
});
