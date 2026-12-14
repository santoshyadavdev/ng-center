import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { ApiPrompt, AuthSession, ServerMeta, Suggestions, TeamRepos } from './api.types';
import { App } from './app';
import { AUTH_HEADER, ApiService, TOKEN_HEADER } from './core/api.service';
import { ConfigService } from './core/config.service';
import {
  BROWSER_REDIRECT,
  NOT_MEMBER_MESSAGE,
  REPO_KEY,
  PENDING_SERVER_KEY,
  SERVER_KEY,
  SESSION_KEY,
  STATE_KEY,
  STATE_MISMATCH_MESSAGE,
  TeamService,
  teamSessionInterceptor,
} from './core/team.service';
import { AuthCallbackView } from './views/auth-callback';
import { HistoryView } from './views/history';
import { OverviewView } from './views/overview';
import { PR_OPENED_MESSAGE, SuggestionsView } from './views/suggestions';

const BASE = 'http://team';
const META: ServerMeta = { version: '1.0.0', minCliVersion: '0.5.0', githubClientId: 'Iv1.abc', orgs: ['acme'], scopes: ['read:org', 'repo'] };
const SESSION: AuthSession = { token: 'ngs_secret', login: 'octocat', expiresAt: '2999-01-01T00:00:00Z' };
const REPOS: TeamRepos = {
  items: [
    { repo: 'acme/web', developers: 3, prompts: 40, averageScore: 1.5, lastActivity: '2026-12-09T10:00:00Z' },
    { repo: 'acme/api', developers: 2, prompts: 10, averageScore: 2, lastActivity: null },
  ],
};
const BEARER = `Bearer ${SESSION.token}`;

function prompt(id: string): ApiPrompt {
  return {
    id, shortId: id.slice(0, 8), agent: 'cursor', sessionId: 's', timestamp: '2026-12-09T10:00:00Z', repo: 'acme/web',
    text: `prompt ${id}`, followUps: [], outcome: 'accepted', score: 0, findings: [],
  };
}

const text = (el: HTMLElement) => el.textContent!.replace(/\s+/g, ' ');
/** Lets promise chains and resource updates that HttpClientTestingController started run to completion. */
const settle = () => new Promise((resolve) => setTimeout(resolve));

describe('Team mode', () => {
  let http: HttpTestingController;
  let redirects: string[];

  function setup(options: { session?: AuthSession | null; server?: string; providers?: unknown[] } = {}) {
    sessionStorage.clear();
    localStorage.clear();
    if (options.session !== null) {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(options.session ?? SESSION));
      sessionStorage.setItem(SERVER_KEY, options.server ?? BASE);
    }
    redirects = [];
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([teamSessionInterceptor])),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: BROWSER_REDIRECT, useValue: (url: string) => redirects.push(url) },
        ...((options.providers ?? []) as never[]),
      ],
    });
    TestBed.inject(ConfigService).config.set({ mode: 'team', apiBase: BASE });
    http = TestBed.inject(HttpTestingController);
  }

  /** Answers GET /api/v1/repos, checking the bearer token and that no repo param is sent. */
  async function flushRepos(repos: TeamRepos = REPOS): Promise<void> {
    TestBed.inject(TeamService);
    TestBed.tick();
    const req = http.expectOne(`${BASE}/api/v1/repos`);
    expect(req.request.headers.get(AUTH_HEADER)).toBe(BEARER);
    expect(req.request.params.has('repo')).toBe(false);
    req.flush(repos);
    await settle();
    TestBed.tick();
  }

  afterEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    http.verify();
  });

  describe('sign-in', () => {
    it('shows the sign-in page without a session and sends the browser to GitHub with a stored state', async () => {
      setup({ session: null });
      const fixture = TestBed.createComponent(App);
      TestBed.tick();
      const el = fixture.nativeElement as HTMLElement;
      expect(el.querySelector('nav')).toBeNull();

      const meta = http.expectOne(`${BASE}/api/v1/meta`);
      expect(meta.request.headers.has(AUTH_HEADER)).toBe(false);
      meta.flush(META);
      await fixture.whenStable();

      const button = [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Sign in with GitHub')!;
      button.click();

      expect(redirects.length).toBe(1);
      const url = new URL(redirects[0]);
      expect(redirects[0]).not.toContain('#');
      expect(`${url.origin}${url.pathname}`).toBe('https://github.com/login/oauth/authorize');
      expect(url.searchParams.get('client_id')).toBe('Iv1.abc');
      expect(url.searchParams.get('redirect_uri')).toBe(`${location.origin}/auth/callback`);
      expect(url.searchParams.get('scope')).toBe('read:org repo');
      const state = url.searchParams.get('state')!;
      expect(state).toMatch(/^[0-9a-f]{32}$/);
      expect(sessionStorage.getItem(STATE_KEY)).toBe(state);
      expect(sessionStorage.getItem(PENDING_SERVER_KEY)).toBe(BASE);
    });

    it('starting a sign-in never re-labels a stored session from another server', () => {
      setup({ server: 'https://old-askright.example.com' });
      TestBed.inject(TeamService).startSignIn(META);
      expect(sessionStorage.getItem(SERVER_KEY)).toBe('https://old-askright.example.com');
    });

    it('never uses a stored session that belongs to another team server', () => {
      setup({ server: 'https://old-askright.example.com' });
      const team = TestBed.inject(TeamService);
      expect(team.signedIn()).toBe(false);
      expect(team.token()).toBeNull();
    });

    it('keeps the stored session when TeamService is created before config.json is in', () => {
      setup();
      const configService = TestBed.inject(ConfigService);
      const loaded = configService.config();
      configService.config.set(null);
      const team = TestBed.inject(TeamService);
      expect(team.token()).toBeNull();
      configService.config.set(loaded);
      expect(team.signedIn()).toBe(true);
      expect(team.token()).toBe(SESSION.token);
      expect(sessionStorage.getItem(SESSION_KEY)).not.toBeNull();
    });

    it('drops a stored session that has expired', () => {
      setup({ session: { ...SESSION, expiresAt: '2000-01-01T00:00:00Z' } });
      const team = TestBed.inject(TeamService);
      expect(team.session()).toBeNull();
      expect(team.signedIn()).toBe(false);
      expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
    });
  });

  describe('callback', () => {
    let navigated: string[];

    async function callback(query: Record<string, string>, storedState: string | null = 'state123', server = BASE) {
      setup({
        session: null,
        providers: [{ provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap(query) } } }],
      });
      if (storedState) sessionStorage.setItem(STATE_KEY, storedState);
      sessionStorage.setItem(PENDING_SERVER_KEY, server);
      navigated = [];
      vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockImplementation(async (url) => {
        navigated.push(String(url));
        return true;
      });
      const fixture = TestBed.createComponent(AuthCallbackView);
      TestBed.tick();
      return { fixture, el: fixture.nativeElement as HTMLElement };
    }

    it('checks the state, exchanges the code, stores the session in sessionStorage and goes to /', async () => {
      const { fixture } = await callback({ code: 'gh-code', state: 'state123' });
      const req = http.expectOne(`${BASE}/api/v1/auth/exchange`);
      expect(req.request.method).toBe('POST');
      expect(req.request.body).toEqual({ code: 'gh-code', redirectUri: `${location.origin}/auth/callback` });
      expect(req.request.headers.has(AUTH_HEADER)).toBe(false);
      req.flush(SESSION);
      await settle();

      expect(JSON.parse(sessionStorage.getItem(SESSION_KEY)!)).toEqual(SESSION);
      expect(localStorage.getItem(SESSION_KEY)).toBeNull();
      expect(sessionStorage.getItem(STATE_KEY)).toBeNull();
      expect(TestBed.inject(TeamService).login()).toBe('octocat');
      expect(navigated).toEqual(['/']);
      // Signed in now, so the repo list loads.
      TestBed.tick();
      http.expectOne(`${BASE}/api/v1/repos`).flush(REPOS);
      expect(fixture.nativeElement.querySelector('[role="alert"]')).toBeNull();
    });

    it('refuses a sign-in started against another team server', async () => {
      const { fixture, el } = await callback({ code: 'gh-code', state: 'state123' }, 'state123', 'https://old-askright.example.com');
      await fixture.whenStable();
      http.expectNone(`${BASE}/api/v1/auth/exchange`);
      expect(text(el.querySelector('[role="alert"]')!)).toContain('The team server changed while you were signing in');
    });

    it('refuses a state mismatch without calling the server', async () => {
      const { fixture, el } = await callback({ code: 'gh-code', state: 'forged' });
      await fixture.whenStable();
      http.expectNone(`${BASE}/api/v1/auth/exchange`);
      expect(text(el.querySelector('[role="alert"]')!)).toContain(STATE_MISMATCH_MESSAGE);
      expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
      expect(navigated).toEqual([]);
    });

    it('refuses a callback when this tab never started sign-in', async () => {
      const { fixture, el } = await callback({ code: 'gh-code', state: 'state123' }, null);
      await fixture.whenStable();
      http.expectNone(`${BASE}/api/v1/auth/exchange`);
      expect(text(el)).toContain(STATE_MISMATCH_MESSAGE);
    });

    it('explains a 403 as not being a member of the allowed organization', async () => {
      const { fixture, el } = await callback({ code: 'gh-code', state: 'state123' });
      http.expectOne(`${BASE}/api/v1/auth/exchange`).flush({ error: 'not a member' }, { status: 403, statusText: 'Forbidden' });
      await settle();
      await fixture.whenStable();
      expect(text(el.querySelector('[role="alert"]')!)).toContain(NOT_MEMBER_MESSAGE);
      expect(TestBed.inject(TeamService).session()).toBeNull();
      expect(navigated).toEqual([]);
    });

    it('explains a sign-in cancelled on GitHub', async () => {
      const { fixture, el } = await callback({ error: 'access_denied', state: 'state123' });
      await fixture.whenStable();
      expect(text(el)).toContain('cancelled on GitHub');
    });
  });

  describe('session', () => {
    it('sends the bearer token and no config token, and clears the session on 401', () => {
      setup();
      const team = TestBed.inject(TeamService);
      const api = TestBed.inject(ApiService);
      expect(team.signedIn()).toBe(true);

      api.get('overview').subscribe({ error: () => undefined });
      const req = http.expectOne((r) => r.url === `${BASE}/api/overview`);
      expect(req.request.headers.get(AUTH_HEADER)).toBe(BEARER);
      expect(req.request.headers.has(TOKEN_HEADER)).toBe(false);
      req.flush({ error: 'session expired' }, { status: 401, statusText: 'Unauthorized' });

      expect(team.session()).toBeNull();
      expect(team.ended()).toBe('expired');
      expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
    });

    it('shows the sign-in page again after a 401', async () => {
      setup();
      const fixture = TestBed.createComponent(App);
      const el = fixture.nativeElement as HTMLElement;
      await flushRepos();
      await fixture.whenStable();
      expect(el.querySelector('nav')).not.toBeNull();

      TestBed.inject(ApiService).get('overview').subscribe({ error: () => undefined });
      http.expectOne((r) => r.url === `${BASE}/api/overview`).flush({}, { status: 401, statusText: 'Unauthorized' });
      TestBed.tick();
      http.expectOne(`${BASE}/api/v1/meta`).flush(META);
      await fixture.whenStable();
      expect(el.querySelector('nav')).toBeNull();
      expect(text(el)).toContain('Your session has ended');
      expect(text(el)).toContain('Sign in with GitHub');
    });

    it('signs out: DELETE /api/v1/auth/session, then clears the session', async () => {
      setup();
      const fixture = TestBed.createComponent(App);
      const el = fixture.nativeElement as HTMLElement;
      await flushRepos();
      await fixture.whenStable();
      expect(text(el.querySelector('.sidebar')!)).toContain('Signed in as octocat');

      [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Sign out')!.click();
      const del = http.expectOne(`${BASE}/api/v1/auth/session`);
      expect(del.request.method).toBe('DELETE');
      expect(del.request.headers.get(AUTH_HEADER)).toBe(BEARER);
      expect(TestBed.inject(TeamService).session()).not.toBeNull();
      del.flush(null, { status: 204, statusText: 'No Content' });
      expect(TestBed.inject(TeamService).session()).toBeNull();
      expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
      TestBed.tick();
      http.expectOne(`${BASE}/api/v1/meta`).flush(META);
    });
  });

  describe('repos', () => {
    it('adds the picked repo to every API call, defaulting to the first and remembering the choice', async () => {
      setup();
      const api = TestBed.inject(ApiService);
      const team = TestBed.inject(TeamService);
      expect(api.request('overview')).toBeUndefined();

      await flushRepos();
      expect(api.request('prompts', { q: 'signals' })).toEqual({
        url: `${BASE}/api/prompts`,
        params: { q: 'signals', repo: 'acme/web' },
        headers: { [AUTH_HEADER]: BEARER },
      });

      team.selectRepo('acme/api');
      expect(localStorage.getItem(REPO_KEY)).toBe('acme/api');
      expect(api.request('overview')?.params).toEqual({ repo: 'acme/api' });

      api.get('mistakes').subscribe();
      const req = http.expectOne((r) => r.url === `${BASE}/api/mistakes`);
      expect(req.request.params.get('repo')).toBe('acme/api');
      req.flush({ items: [] });
    });

    it('falls back to the first repo when the remembered one is gone', async () => {
      setup();
      localStorage.setItem(REPO_KEY, 'acme/old');
      await flushRepos();
      expect(TestBed.inject(TeamService).repo()).toBe('acme/web');
    });

    it('shows the repo picker and the login in the sidebar', async () => {
      setup();
      const fixture = TestBed.createComponent(App);
      await flushRepos();
      await fixture.whenStable();
      const select = (fixture.nativeElement as HTMLElement).querySelector('#repo-select') as HTMLSelectElement;
      expect([...select.options].map((o) => o.value)).toEqual(['acme/web', 'acme/api']);
      expect(select.value).toBe('acme/web');
      select.value = 'acme/api';
      select.dispatchEvent(new Event('change'));
      expect(TestBed.inject(TeamService).repo()).toBe('acme/api');
    });

    it('explains how developers start syncing when the server has no repos', async () => {
      setup();
      const fixture = TestBed.createComponent(App);
      await flushRepos({ items: [] });
      await fixture.whenStable();
      const el = fixture.nativeElement as HTMLElement;
      expect(text(el)).toContain(`askright init --team ${BASE}`);
      expect(text(el)).toContain('askright login');
      expect(el.querySelector('#repo-select')).toBeNull();
    });
  });

  describe('views', () => {
    it('History: passes the repo, hides every delete control and explains sharing and deletion', async () => {
      setup();
      const fixture = TestBed.createComponent(HistoryView);
      await flushRepos();
      const req = http.expectOne((r) => r.url === `${BASE}/api/prompts`);
      expect(req.request.params.get('repo')).toBe('acme/web');
      expect(req.request.headers.get(AUTH_HEADER)).toBe(BEARER);
      req.flush({ total: 1, items: [prompt('aaaaaaaa1')] });
      await fixture.whenStable();

      const el = fixture.nativeElement as HTMLElement;
      expect(el.querySelectorAll('app-prompt-card').length).toBe(1);
      expect(el.querySelector('app-delete-all-dialog')).toBeNull();
      expect(el.querySelector('.prompt-actions')).toBeNull();
      expect([...el.querySelectorAll('button')].some((b) => /delete/i.test(b.textContent ?? ''))).toBe(false);
      expect(text(el)).toContain('Only prompts from developers in sharing mode appear here.');
      expect(text(el)).toContain('Developers delete their prompts locally with askright delete. Deletions sync to this server.');
    });

    it('Overview: does not request /api/review and hides the Latest review card', async () => {
      setup();
      const fixture = TestBed.createComponent(OverviewView);
      await flushRepos();
      for (const path of ['overview', 'scores', 'mistakes', 'digest']) {
        const req = http.expectOne((r) => r.url === `${BASE}/api/${path}`);
        expect(req.request.params.get('repo')).toBe('acme/web');
      }
      http.expectNone((r) => r.url === `${BASE}/api/review`);
      expect(text(fixture.nativeElement)).not.toContain('Latest review');
    });

    it('Overview: shows the token usage cards the team server sends', async () => {
      setup();
      const fixture = TestBed.createComponent(OverviewView);
      await flushRepos();
      http.expectOne((r) => r.url === `${BASE}/api/overview`).flush({
        repo: 'acme/web', prompts: 4, deleted: 0, toImprove: 1, averageScore: 1, lastPromptAt: null, byAgent: {},
        usage: { prompts: 3, tokens: 1_200_000, correctionTokens: 300_000 },
      });
      http.expectOne((r) => r.url === `${BASE}/api/scores`).flush({ bucket: 'day', points: [] });
      http.expectOne((r) => r.url === `${BASE}/api/mistakes`).flush({ items: [] });
      http.expectOne((r) => r.url === `${BASE}/api/digest`).flush({
        from: '2026-12-08T10:00:00Z', to: '2026-12-09T10:00:00Z', prompts: 0, averageScore: 0, previous: { prompts: 0, averageScore: 0 },
        trend: 'no-data', topMistakes: [], hints: [], pendingSuggestions: 0,
      });
      await fixture.whenStable();
      const o = text(fixture.nativeElement);
      expect(o).toContain('Tokens used1.2M');
      expect(o).toContain('Spent on corrections300k');
      expect(o).toContain('25% of tokens');
      expect(o).not.toContain('$');
    });

    it('History: shared prompts show their usage line', async () => {
      setup();
      const fixture = TestBed.createComponent(HistoryView);
      await flushRepos();
      const tu = (input: number) => ({ input, output: 0, cacheWrite: 0, cacheRead: 0 });
      http
        .expectOne((r) => r.url === `${BASE}/api/prompts`)
        .flush({ total: 1, items: [{ ...prompt('aaaaaaaa1'), usage: { first: tu(32_000), corrections: tu(52_000) } }] });
      await fixture.whenStable();
      expect(text((fixture.nativeElement as HTMLElement).querySelector('.usage-line')!)).toContain('84k tokens');
    });

    it('Suggestions: approving opens a pull request and links to it', async () => {
      setup();
      const fixture = TestBed.createComponent(SuggestionsView);
      await flushRepos();
      const list: Suggestions = {
        items: [
          {
            id: 1, line: '- Name the file', reason: 'Shared by 3 developers.', source: 'rule', ruleId: 'vague-reference',
            status: 'pending', createdAt: '2026-12-09T10:00:00Z', decidedAt: null,
          },
        ],
      };
      http.expectOne((r) => r.url === `${BASE}/api/suggestions` && r.params.get('repo') === 'acme/web').flush(list);
      await fixture.whenStable();
      const el = fixture.nativeElement as HTMLElement;
      expect(text(el)).toContain('Approving opens a pull request under your GitHub account');

      [...el.querySelectorAll('li.suggestion button')].find((b) => b.textContent?.trim() === 'Approve')!.dispatchEvent(new Event('click'));
      const approve: TestRequest = http.expectOne((r) => r.url === `${BASE}/api/suggestions/1/approve`);
      expect(approve.request.method).toBe('POST');
      expect(approve.request.params.get('repo')).toBe('acme/web');
      expect(approve.request.headers.get(AUTH_HEADER)).toBe(BEARER);
      approve.flush({ status: 'pr-opened', url: 'https://github.com/acme/web/pull/42' });
      TestBed.tick();
      http.expectOne((r) => r.url === `${BASE}/api/suggestions`).flush({ items: [{ ...list.items[0], status: 'approved' }] });
      await fixture.whenStable();

      const status = el.querySelector('[role="status"]')!;
      expect(text(status as HTMLElement)).toContain(PR_OPENED_MESSAGE);
      expect(status.querySelector('a')?.getAttribute('href')).toBe('https://github.com/acme/web/pull/42');
    });
  });
});
