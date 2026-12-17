import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import {
  check,
  GITHUB_SCOPES,
  RepoSlug,
  SESSION_PREFIX,
  VERSION_HEADER,
  type AuthSession,
  type GitHubTokens,
  type NamesResponse,
  type ServerMeta,
  type TeamDecideResult,
  type TeamRepos,
} from 'askright/team';
import semver from 'semver';
import { Auth, githubFailure, type Caller } from './auth.js';
import { TtlCache } from './cache.js';
import type { Config } from './config.js';
import { newSessionToken, sha256, TokenCipher } from './crypto.js';
import { repoAverage, repoTotals, teamDigest, teamMistakes, teamOverview, teamPrompts, teamScores, teamSuggestions } from './dashboard.js';
import type { Db } from './db/db.js';
import { GitHubError, type GitHubClient } from './github.js';
import { HttpError, readJson, sendJson } from './http.js';
import { applySync, parseSync } from './sync.js';

export interface AppOptions {
  config: Config;
  db: Db;
  github: GitHubClient;
  version: string;
  now?: () => Date;
  /** Request log line (method, path, status, ms). Never receives tokens or query strings. */
  log?: (line: string) => void;
}

const AGENTS = new Set(['claude-code', 'copilot', 'cursor', 'codex']);
const SESSION_HOURS = 8;
const MAX_ORG_MEMBERS = 500;
const HOUR = 3_600_000;

/** Same `since` rule as the CLI: an ISO date, or Nh / Nd back from now. */
function parseSince(value: string, now: Date): Date {
  const rel = /^(\d+)([hd])$/.exec(value);
  if (rel) {
    const t = new Date(now.getTime() - Number(rel[1]) * (rel[2] === 'h' ? HOUR : 24 * HOUR));
    if (!Number.isNaN(t.getTime())) return t;
  } else if (/^\d{4}-\d{2}-\d{2}/.test(value) && !Number.isNaN(new Date(value).getTime())) {
    return new Date(value);
  }
  throw new HttpError(400, `Invalid since "${value}". Use an ISO date (2026-10-01), hours (24h) or days (7d).`);
}

function intParam(value: string | null, fallback: number, max: number): number {
  if (value === null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) throw new HttpError(400, `Invalid number "${value}"`);
  return Math.min(n, max);
}

function repoParam(url: URL, required: true): string;
function repoParam(url: URL, required: false): string | null;
function repoParam(url: URL, required: boolean): string | null {
  const raw = url.searchParams.get('repo');
  if (!raw) {
    if (required) throw new HttpError(400, 'Add ?repo=owner/name');
    return null;
  }
  const r = check(RepoSlug, raw.toLowerCase());
  if (!r.ok) throw new HttpError(400, `Invalid repo "${raw}": use owner/name`);
  return r.value;
}

export function createApp(opts: AppOptions): { server: Server; handle: (req: IncomingMessage, res: ServerResponse) => Promise<void> } {
  const { config, db, github } = opts;
  const now = opts.now ?? (() => new Date());
  const cipher = new TokenCipher(config.secret);
  const auth = new Auth(config, db, github, cipher, now);
  const names = new TtlCache<string[]>(HOUR, () => now().getTime(), 100);
  const allowed = new Set(config.allowedOrigins);

  const meta: ServerMeta = {
    version: opts.version,
    minCliVersion: config.minCliVersion,
    githubClientId: config.githubClientId,
    orgs: config.orgs,
    scopes: [...GITHUB_SCOPES],
  };

  function checkVersion(req: IncomingMessage): void {
    const header = req.headers[VERSION_HEADER];
    const given = typeof header === 'string' ? semver.valid(header.trim()) : null;
    if (!given || semver.lt(given, config.minCliVersion)) {
      throw new HttpError(
        426,
        `${given ? `askright ${given} is too old for this team server` : 'This team server needs the X-Askright-Version header'}. Install askright ${config.minCliVersion} or later: npm install -g askright@latest`,
        { minCliVersion: config.minCliVersion },
      );
    }
  }

  async function withRepo(req: IncomingMessage, url: URL): Promise<{ caller: Caller; repo: string }> {
    const caller = await auth.authenticate(req);
    const repo = repoParam(url, true);
    await auth.requireRepo(caller, repo);
    return { caller, repo };
  }

  async function visibleRepos(caller: Caller) {
    const rows = await repoTotals(db);
    const visible = await Promise.all(rows.map((r) => auth.canSee(caller, r.repo)));
    return rows.filter((_, i) => visible[i]);
  }

  async function createSession(body: unknown): Promise<AuthSession> {
    const { code, redirectUri } = (body ?? {}) as Record<string, unknown>;
    if (typeof code !== 'string' || !code || typeof redirectUri !== 'string') throw new HttpError(400, 'Send { code, redirectUri }');
    let uri: URL;
    try {
      uri = new URL(redirectUri);
    } catch {
      throw new HttpError(400, 'redirectUri is not a URL');
    }
    if (!allowed.has(uri.origin)) throw new HttpError(400, `redirectUri origin ${uri.origin} is not in ASKRIGHT_ALLOWED_ORIGINS`);
    if (uri.hash) throw new HttpError(400, 'redirectUri must not have a #fragment; GitHub rejects those');
    let tokens;
    try {
      tokens = await github.exchangeCode(code, redirectUri);
    } catch (err) {
      if (err instanceof GitHubError && err.status === 401) throw new HttpError(401, err.message);
      githubFailure(err);
    }
    const caller = await auth.resolveGithubToken(tokens.accessToken);
    const token = newSessionToken();
    let expires = new Date(now().getTime() + SESSION_HOURS * HOUR);
    if (tokens.expiresAt && new Date(tokens.expiresAt) < expires) expires = new Date(tokens.expiresAt);
    await db.query('DELETE FROM sessions WHERE expires_at < $1', [now().toISOString()]);
    await db.query('INSERT INTO sessions (token_hash, login, github_token_enc, expires_at) VALUES ($1, $2, $3, $4)', [
      sha256(token),
      caller.login,
      cipher.encrypt(tokens.accessToken),
      expires.toISOString(),
    ]);
    return { token, login: caller.login, expiresAt: expires.toISOString() };
  }

  async function decide(req: IncomingMessage, url: URL, id: number, action: 'approve' | 'reject'): Promise<TeamDecideResult> {
    const { caller, repo } = await withRepo(req, url);
    const [found] = await db.query<{ status: string; line: string }>('SELECT status, line FROM team_suggestions WHERE id = $1 AND repo = $2', [id, repo]);
    if (!found) throw new HttpError(404, 'No such suggestion');
    // Claim the suggestion first, so two approvals at once can't open two PRs.
    const claimed = await db.query(
      `UPDATE team_suggestions SET status = $3, decided_at = $4 WHERE id = $1 AND repo = $2 AND status = 'pending' RETURNING id`,
      [id, repo, action === 'reject' ? 'rejected' : 'approved', now().toISOString()],
    );
    if (!claimed.length) throw new HttpError(409, `Already ${found.status === 'pending' ? 'being decided' : found.status}`);
    if (action === 'reject') return { status: 'rejected' };
    const [owner, name] = repo.split('/') as [string, string];
    try {
      const result = await github.openAgentsPr(caller.githubToken, owner, name, { id, line: found.line });
      if (result.status === 'pr-opened') {
        await db.query('UPDATE team_suggestions SET pr_url = $2 WHERE id = $1', [id, result.url]);
        return { status: 'pr-opened', url: result.url };
      }
      return { status: 'already-in-file' };
    } catch (err) {
      await db.query(`UPDATE team_suggestions SET status = 'pending', decided_at = NULL WHERE id = $1`, [id]);
      if (err instanceof GitHubError) throw new HttpError(502, `Could not open the pull request: ${err.message}`);
      throw err;
    }
  }

  async function route(req: IncomingMessage, url: URL): Promise<{ status: number; body?: unknown }> {
    const method = req.method ?? 'GET';
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const q = url.searchParams;
    const ok = (body: unknown) => ({ status: 200, body });

    if (path === '/healthz' && method === 'GET') {
      try {
        await db.query('SELECT 1');
        return ok({ ok: true });
      } catch {
        return { status: 503, body: { error: 'Database unreachable' } };
      }
    }
    if (path === '/api/v1/meta' && method === 'GET') return ok(meta);

    if (path === '/api/v1/auth/exchange' && method === 'POST') return ok(await createSession(await readJson(req)));
    if (path === '/api/v1/auth/refresh' && method === 'POST') {
      const { refreshToken } = ((await readJson(req)) ?? {}) as Record<string, unknown>;
      if (typeof refreshToken !== 'string' || !refreshToken) throw new HttpError(400, 'Send { refreshToken }');
      try {
        const t = await github.refresh(refreshToken);
        const body: GitHubTokens = { accessToken: t.accessToken, ...(t.refreshToken ? { refreshToken: t.refreshToken } : {}), ...(t.expiresAt ? { expiresAt: t.expiresAt } : {}) };
        return ok(body);
      } catch (err) {
        if (err instanceof GitHubError && err.status === 401) throw new HttpError(401, `${err.message}. Run askright login again.`);
        githubFailure(err);
      }
    }
    if (path === '/api/v1/auth/session' && method === 'DELETE') {
      const token = Auth.bearer(req);
      if (!token.startsWith(SESSION_PREFIX)) throw new HttpError(400, 'Only dashboard sessions can be signed out here');
      await db.query('DELETE FROM sessions WHERE token_hash = $1', [sha256(token)]);
      return { status: 204 };
    }

    if (path === '/api/v1/sync' && method === 'POST') {
      checkVersion(req);
      const caller = await auth.authenticate(req);
      const body = parseSync(await readJson(req));
      await auth.requireRepo(caller, body.repo);
      return ok(await applySync(db, body, config.storeUploader ? caller.login : null));
    }
    if (path === '/api/v1/names' && method === 'GET') {
      const { caller, repo } = await withRepo(req, url);
      const org = repo.split('/')[0]!;
      try {
        const list = await names.getOrSet(org, () => github.orgMemberNames(caller.githubToken, org, MAX_ORG_MEMBERS));
        return ok({ names: list } satisfies NamesResponse);
      } catch (err) {
        githubFailure(err);
      }
    }
    if (path === '/api/v1/repos' && method === 'GET') {
      const caller = await auth.authenticate(req);
      const rows = await visibleRepos(caller);
      const body: TeamRepos = {
        items: rows.map((r) => ({ repo: r.repo, developers: r.developers, prompts: r.prompts, averageScore: repoAverage(r), lastActivity: r.last_day })),
      };
      return ok(body);
    }

    // Team dashboard: the local dashboard's API, scoped by ?repo=.
    if (path.startsWith('/api/') && !path.startsWith('/api/v1/')) {
      if (method === 'DELETE') {
        throw new HttpError(405, 'Deleting is not available on the team server. Delete the prompt locally with `askright delete`; the deletion syncs.');
      }
      const sub = path.slice(4);
      if (method === 'GET' && sub === '/repos') {
        const caller = await auth.authenticate(req);
        const rows = await visibleRepos(caller);
        return ok({ items: rows.map((r) => ({ repo: r.repo, current: false, initialized: true, prompts: r.prompts, averageScore: repoAverage(r) })) });
      }
      if (method === 'GET' && sub === '/overview') {
        const { repo } = await withRepo(req, url);
        return ok(await teamOverview(db, repo));
      }
      if (method === 'GET' && sub === '/prompts') {
        const agent = q.get('agent') || undefined;
        if (agent && !AGENTS.has(agent)) throw new HttpError(400, `Unknown agent "${agent}"`);
        const sort = q.get('sort') || 'recent';
        if (sort !== 'recent' && sort !== 'score') throw new HttpError(400, `Unknown sort "${sort}"`);
        const limit = intParam(q.get('limit'), 50, 500);
        const offset = intParam(q.get('offset'), 0, 1_000_000);
        const since = q.get('since') ? parseSince(q.get('since')!, now()).toISOString() : undefined;
        const improve = q.get('improve') || '0';
        if (improve !== '0' && improve !== '1') throw new HttpError(400, `Invalid flag "${improve}"`);
        const { repo } = await withRepo(req, url);
        return ok(await teamPrompts(db, repo, { q: q.get('q') ?? undefined, agent, since, improve: improve === '1', sort, limit, offset }));
      }
      if (method === 'GET' && sub === '/scores') {
        const bucket = q.get('bucket') || 'day';
        if (bucket !== 'day' && bucket !== 'week') throw new HttpError(400, `Unknown bucket "${bucket}"`);
        const since = parseSince(q.get('since') || '30d', now());
        const { repo } = await withRepo(req, url);
        return ok(await teamScores(db, repo, bucket, since, now()));
      }
      if (method === 'GET' && sub === '/mistakes') {
        const since = q.get('since') ? parseSince(q.get('since')!, now()) : undefined;
        const { repo } = await withRepo(req, url);
        return ok(await teamMistakes(db, repo, since));
      }
      if (method === 'GET' && sub === '/digest') {
        const from = parseSince(q.get('since') || '24h', now());
        const { repo } = await withRepo(req, url);
        return ok(await teamDigest(db, repo, from, now()));
      }
      if (method === 'GET' && sub === '/suggestions') {
        const { repo } = await withRepo(req, url);
        return ok(await teamSuggestions(db, repo));
      }
      const m = /^\/suggestions\/(\d{1,9})\/(approve|reject)$/.exec(sub);
      if (method === 'POST' && m) return ok(await decide(req, url, Number(m[1]), m[2] as 'approve' | 'reject'));
    }
    throw new HttpError(404, 'Not found');
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const started = Date.now();
    const url = new URL(req.url ?? '/', 'http://server');
    let status = 500;
    try {
      const origin = req.headers.origin;
      if (origin !== undefined) {
        if (!allowed.has(origin)) throw new HttpError(403, `Origin ${origin} is not allowed. Add it to ASKRIGHT_ALLOWED_ORIGINS.`);
        res.setHeader('access-control-allow-origin', origin);
        res.setHeader('vary', 'Origin');
        if (req.method === 'OPTIONS') {
          res.writeHead((status = 204), {
            'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
            'access-control-allow-headers': `authorization, content-type, ${VERSION_HEADER}`,
            'access-control-max-age': '600',
          });
          res.end();
          return;
        }
      } else if (req.method === 'OPTIONS') {
        res.writeHead((status = 204)).end();
        return;
      }
      const r = await route(req, url);
      status = r.status;
      if (r.body === undefined) res.writeHead(status).end();
      else sendJson(res, status, r.body);
    } catch (err) {
      if (err instanceof HttpError) {
        status = err.status;
        sendJson(res, status, { error: err.message, ...err.extra });
      } else {
        status = 500;
        opts.log?.(`error ${req.method} ${url.pathname}: ${err instanceof Error ? err.message : String(err)}`);
        sendJson(res, 500, { error: 'Internal server error' });
      }
    } finally {
      opts.log?.(`${req.method} ${url.pathname} ${status} ${Date.now() - started}ms`);
    }
  }

  const server = createServer((req, res) => void handle(req, res));
  return { server, handle };
}
