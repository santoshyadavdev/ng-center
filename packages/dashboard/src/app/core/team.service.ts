import { DOCUMENT } from '@angular/common';
import { HttpErrorResponse, HttpInterceptorFn, httpResource } from '@angular/common/http';
import { Injectable, InjectionToken, Injector, computed, inject, signal } from '@angular/core';
import { catchError, firstValueFrom, throwError } from 'rxjs';
import { AuthSession, ServerMeta, TeamRepos } from '../api.types';
import { ApiService } from './api.service';
import { ConfigService } from './config.service';
import { describeError } from './format';

/** sessionStorage: the dashboard session (never localStorage, so it ends with the tab). */
export const SESSION_KEY = 'askright.session';
/** sessionStorage: the OAuth `state` sent to GitHub, checked on the way back. */
export const STATE_KEY = 'askright.oauthState';
/**
 * sessionStorage: the team server (`apiBase`) that issued the stored session. A session is only used while
 * config.json points at that server, so it never goes to a different one.
 */
export const SERVER_KEY = 'askright.server';
/** sessionStorage: the team server a sign-in was started against; the code from GitHub only goes there. */
export const PENDING_SERVER_KEY = 'askright.pendingServer';
/** localStorage: the repo picked in the sidebar. Not secret. */
export const REPO_KEY = 'askright.repo';

export const GITHUB_AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
/** Relative to the base href, so the app also works when served under a path. */
export const CALLBACK_PATH = 'auth/callback';
/** protocol.ts GITHUB_SCOPES; used when /api/v1/meta sends none. */
export const DEFAULT_SCOPES = ['read:org', 'repo'];

export const STATE_MISMATCH_MESSAGE =
  'The sign-in could not be verified: the state GitHub sent back does not match the one this tab started with. ' +
  'This happens when sign-in was started in another tab or the page was reloaded. Sign in again.';
export const NOT_MEMBER_MESSAGE =
  'Your GitHub account is not a member of the GitHub organization this team server allows. ' +
  'Ask an owner of the organization to add you, then sign in again.';
export const SESSION_ENDED_MESSAGE = 'Your session has ended. Sign in again to continue.';

/** Sends the browser to another site. A token so tests can capture the URL instead of leaving the page. */
export const BROWSER_REDIRECT = new InjectionToken<(url: string) => void>('BROWSER_REDIRECT', {
  providedIn: 'root',
  factory: () => {
    const doc = inject(DOCUMENT);
    return (url: string) => doc.location.assign(url);
  },
});

/** The GitHub authorize URL for the web flow. Everything goes in the query string, never a fragment. */
export function authorizeUrl(meta: Pick<ServerMeta, 'githubClientId' | 'scopes'>, redirectUri: string, state: string): string {
  const params = new URLSearchParams({
    client_id: meta.githubClientId,
    redirect_uri: redirectUri,
    scope: (meta.scopes?.length ? meta.scopes : DEFAULT_SCOPES).join(' '),
    state,
  });
  return `${GITHUB_AUTHORIZE_URL}?${params.toString()}`;
}

export class SignInError extends Error {}

export interface CallbackParams {
  code: string | null;
  state: string | null;
  error: string | null;
  errorDescription: string | null;
}

/**
 * Team mode state: the GitHub sign-in session, the team server's repos and the picked repo.
 * ApiService reads `token()` and `repo()` from here; this service reaches the API through ApiService
 * (looked up lazily, since ApiService injects this service).
 */
@Injectable({ providedIn: 'root' })
export class TeamService {
  private readonly config = inject(ConfigService);
  private readonly injector = inject(Injector);
  private readonly doc = inject(DOCUMENT);
  private readonly redirect = inject(BROWSER_REDIRECT);
  private api(): ApiService {
    return this.injector.get(ApiService);
  }

  /** The stored session and the team server it belongs to. Read before config.json is in (the interceptor creates
   * this service during that request), so it is only used once the configured server is known and matches. */
  private readonly sessionState = signal<StoredSession | null>(readSession());
  readonly session = computed(() => {
    const stored = this.sessionState();
    const config = this.config.config();
    return stored && config && stored.server === config.apiBase ? stored.session : null;
  });
  readonly signedIn = computed(() => this.config.isTeam() && this.session() !== null);
  readonly login = computed(() => this.session()?.login ?? null);
  /** Why the last session ended, for the sign-in page. */
  readonly ended = signal<'expired' | 'signed-out' | null>(null);
  readonly signingOut = signal(false);

  readonly repos = httpResource<TeamRepos>(() => (this.signedIn() ? this.api().v1Request('repos') : undefined));
  private readonly chosenRepo = signal<string | null>(storage('local')?.getItem(REPO_KEY) ?? null);
  /** The picked repo if the server still has it, else the first one; null until the list is in, or if it is empty. */
  readonly repo = computed(() => {
    if (!this.signedIn() || !this.repos.hasValue()) return null;
    const items = this.repos.value().items;
    const chosen = this.chosenRepo();
    return items.some((r) => r.repo === chosen) ? chosen : (items[0]?.repo ?? null);
  });

  private expiryTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    this.scheduleExpiry();
  }

  /** The bearer token, or null when there is no session or it has passed `expiresAt`. */
  token(): string | null {
    const s = this.session();
    return s && !hasExpired(s) ? s.token : null;
  }

  /** The team server this tab talks to. */
  private server(): string {
    return this.config.config()?.apiBase ?? '';
  }

  /** `<base href>auth/callback`: must match the OAuth app's callback URL and an allowed origin on the server. */
  redirectUri(): string {
    return new URL(CALLBACK_PATH, this.doc.baseURI).href;
  }

  /** Stores a fresh `state` in sessionStorage and sends the browser to GitHub. */
  startSignIn(meta: Pick<ServerMeta, 'githubClientId' | 'scopes'>): void {
    const state = randomState();
    storage('session')?.setItem(STATE_KEY, state);
    storage('session')?.setItem(PENDING_SERVER_KEY, this.server());
    this.redirect(authorizeUrl(meta, this.redirectUri(), state));
  }

  /** Checks `state`, exchanges the code for a session and stores it. Throws SignInError with a message to show. */
  async completeSignIn(q: CallbackParams): Promise<void> {
    const expected = storage('session')?.getItem(STATE_KEY) ?? null;
    const pendingServer = storage('session')?.getItem(PENDING_SERVER_KEY) ?? null;
    storage('session')?.removeItem(STATE_KEY);
    storage('session')?.removeItem(PENDING_SERVER_KEY);
    if (q.error) {
      throw new SignInError(
        q.error === 'access_denied'
          ? 'The sign-in was cancelled on GitHub. Sign in again when you are ready.'
          : `GitHub could not complete the sign-in: ${q.errorDescription || q.error}`,
      );
    }
    if (!expected || !q.state || q.state !== expected) throw new SignInError(STATE_MISMATCH_MESSAGE);
    if (pendingServer !== this.server()) {
      throw new SignInError('The team server changed while you were signing in. Sign in again.');
    }
    if (!q.code) throw new SignInError('GitHub did not send a sign-in code. Sign in again.');

    let session: AuthSession;
    try {
      session = await firstValueFrom(this.api().exchangeCode({ code: q.code, redirectUri: this.redirectUri() }));
    } catch (err) {
      throw new SignInError(describeExchangeError(err));
    }
    if (!isSession(session) || hasExpired(session)) throw new SignInError('The team server sent back an invalid session. Sign in again.');
    this.setSession(session);
  }

  setSession(session: AuthSession): void {
    storage('session')?.setItem(SESSION_KEY, JSON.stringify(session));
    storage('session')?.setItem(SERVER_KEY, this.server());
    this.ended.set(null);
    this.sessionState.set({ session, server: this.server() });
    this.scheduleExpiry();
  }

  clearSession(reason: 'expired' | 'signed-out' = 'expired'): void {
    clearTimeout(this.expiryTimer);
    storage('session')?.removeItem(SESSION_KEY);
    if (this.sessionState() !== null) this.ended.set(reason);
    this.sessionState.set(null);
  }

  /** Ends the session on the server, then locally (also when the server call fails). */
  signOut(): void {
    if (!this.token()) {
      this.clearSession('signed-out');
      return;
    }
    this.signingOut.set(true);
    const done = () => {
      this.signingOut.set(false);
      this.clearSession('signed-out');
    };
    this.api().endSession().subscribe({ error: done, complete: done });
  }

  selectRepo(repo: string): void {
    this.chosenRepo.set(repo);
    storage('local')?.setItem(REPO_KEY, repo);
  }

  private scheduleExpiry(): void {
    clearTimeout(this.expiryTimer);
    const s = this.sessionState()?.session;
    if (!s) return;
    const ms = Date.parse(s.expiresAt) - Date.now();
    if (ms <= 0) {
      this.clearSession();
      return;
    }
    // setTimeout holds at most ~24.8 days; check again then.
    this.expiryTimer = setTimeout(() => (hasExpired(s) ? this.clearSession() : this.scheduleExpiry()), Math.min(ms, 2 ** 31 - 1));
  }
}

/** On a 401 for a request that carried the current session token, drop the session: the shell shows sign-in. */
export const teamSessionInterceptor: HttpInterceptorFn = (req, next) => {
  const team = inject(TeamService);
  return next(req).pipe(
    catchError((err: unknown) => {
      const auth = req.headers.get('Authorization');
      const token = team.session()?.token;
      if (err instanceof HttpErrorResponse && err.status === 401 && token && auth === `Bearer ${token}`) team.clearSession('expired');
      return throwError(() => err);
    }),
  );
};

export function describeExchangeError(err: unknown): string {
  if (err instanceof HttpErrorResponse) {
    if (err.status === 403) return NOT_MEMBER_MESSAGE;
    if (err.status === 400 || err.status === 401) {
      return 'GitHub did not accept the sign-in code. It may have expired or been used already. Sign in again.';
    }
  }
  return describeError(err, 'team');
}

function storage(kind: 'session' | 'local'): Storage | null {
  try {
    return kind === 'session' ? globalThis.sessionStorage : globalThis.localStorage;
  } catch {
    return null;
  }
}

function isSession(value: unknown): value is AuthSession {
  const s = value as Partial<AuthSession> | null;
  return (
    !!s && typeof s.token === 'string' && !!s.token && typeof s.login === 'string' && typeof s.expiresAt === 'string' &&
    !Number.isNaN(Date.parse(s.expiresAt))
  );
}

function hasExpired(s: AuthSession): boolean {
  return Date.parse(s.expiresAt) <= Date.now();
}

interface StoredSession {
  session: AuthSession;
  /** The `apiBase` it was issued by. A session for another team server is never sent to this one. */
  server: string;
}

function readSession(): StoredSession | null {
  try {
    const raw = storage('session')?.getItem(SESSION_KEY);
    const server = storage('session')?.getItem(SERVER_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (typeof server === 'string' && isSession(parsed) && !hasExpired(parsed)) return { session: parsed, server };
  } catch {
    // Unreadable: treat as signed out.
  }
  storage('session')?.removeItem(SESSION_KEY);
  return null;
}

function randomState(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
