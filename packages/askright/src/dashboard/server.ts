import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { isInitialized, repoDbPath } from '../config/paths.js';
import type { AgentId } from '../core/index.js';
import { weaknessScore } from '../report/score.js';
import { StateStore, Store } from '../store/index.js';
import { parseSince, previousFrom } from '../util/since.js';
import { buildProfile, EMPTY_PROFILE } from '../context/index.js';
import { approve } from '../suggest/approve.js';
import { digestExtras } from '../suggest/extras.js';
import { refreshRuleSuggestions } from '../suggest/rules.js';
import type { DashboardConfig, DecideResult, LatestReview, PromptPage, Repos, Suggestions } from './api.js';
import { digest, mistakes, overview, scoreSeries, toApiPrompt, type DigestExtras } from './data.js';

export interface DashboardOptions {
  repo: string;
  /** Machine state, for the Repos view. */
  statePath: string;
  /** Built dashboard app; null serves the API only. */
  staticDir: string | null;
  token?: string;
  now?: () => Date;
  /** Extra digest content (hints, pending suggestions); filled in by milestone 4. */
  digestExtras?: (store: Store) => DigestExtras;
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};
const AGENTS = new Set(['claude-code', 'copilot', 'cursor', 'codex']);

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function send(res: ServerResponse, status: number, body: unknown): void {
  const json = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(json);
}

function sameToken(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Local dashboard server. Binds to 127.0.0.1 only. Two guards keep other web pages out:
 * the Host header must be 127.0.0.1:<port> or localhost:<port> (blocks DNS rebinding), and
 * every /api call needs the per-run token (blocks cross-site requests). The token is only in the link
 * `askright dashboard` prints and opens (`/#token=...`), never served: other users on this computer can
 * reach 127.0.0.1 too, but not the terminal or browser of the user who started the dashboard.
 */
export function createDashboardServer(opts: DashboardOptions): { server: Server; token: string } {
  const token = opts.token ?? randomBytes(24).toString('base64url');
  const now = opts.now ?? (() => new Date());

  const withStore = <T>(fn: (store: Store) => T): T => {
    if (!isInitialized(opts.repo)) throw new HttpError(404, `askright is not set up in ${opts.repo}`);
    const store = new Store(repoDbPath(opts.repo));
    try {
      return fn(store);
    } finally {
      store.close();
    }
  };

  const since = (value: string | null, fallback?: string, at: Date = now()): string | undefined => {
    const v = value ?? fallback;
    if (v === undefined || v === '') return undefined;
    try {
      return parseSince(v, at);
    } catch (err) {
      throw new HttpError(400, (err as Error).message);
    }
  };

  const intParam = (value: string | null, fallback: number, max: number): number => {
    if (value === null) return fallback;
    const n = Number(value);
    if (!Number.isInteger(n) || n < 0) throw new HttpError(400, `Invalid number "${value}"`);
    return Math.min(n, max);
  };

  /** `1` = on; absent, empty or `0` = off. */
  const flagParam = (value: string | null): boolean => {
    if (value === null || value === '' || value === '0') return false;
    if (value === '1') return true;
    throw new HttpError(400, `Invalid flag "${value}"`);
  };

  function api(req: IncomingMessage, url: URL): unknown {
    const path = url.pathname.replace(/^\/api/, '');
    const q = url.searchParams;
    if (req.method === 'GET' && path === '/overview') {
      return withStore((s) => overview(opts.repo, s.listEvents(), s.countDeleted()));
    }
    if (req.method === 'GET' && path === '/prompts') {
      const agent = q.get('agent') || undefined;
      if (agent && !AGENTS.has(agent)) throw new HttpError(400, `Unknown agent "${agent}"`);
      const sort = q.get('sort') ?? 'recent';
      if (sort !== 'recent' && sort !== 'score') throw new HttpError(400, `Unknown sort "${sort}"`);
      const improve = flagParam(q.get('improve'));
      const limit = intParam(q.get('limit'), 50, 500);
      const offset = intParam(q.get('offset'), 0, Number.MAX_SAFE_INTEGER);
      return withStore((s): PromptPage => {
        let events = s.listEvents({ agent: agent as AgentId | undefined, since: since(q.get('since')), q: q.get('q') ?? undefined });
        if (improve) events = events.filter((e) => weaknessScore(e) > 0);
        if (sort === 'score') events.sort((a, b) => weaknessScore(b) - weaknessScore(a) || b.timestamp.localeCompare(a.timestamp));
        const rewrites = s.rewrites();
        return { total: events.length, items: events.slice(offset, offset + limit).map((e) => toApiPrompt(e, rewrites.get(e.id))) };
      });
    }
    if (req.method === 'DELETE' && path === '/prompts') {
      if (q.get('all') !== '1') throw new HttpError(400, 'Add ?all=1 to delete every prompt');
      return withStore((s) => ({ deleted: s.deleteAll() }));
    }
    const one = /^\/prompts\/([0-9a-f]{6,64})$/.exec(path);
    if (req.method === 'DELETE' && one) {
      return withStore((s) => {
        const ids = s.resolveId(one[1]!);
        if (ids.length !== 1) throw new HttpError(ids.length ? 409 : 404, ids.length ? 'Ambiguous id' : 'No such prompt');
        const deleted = s.deleteEvents(ids);
        // The Stop hook can replace a pending prompt with its complete form (a new id) between the lookup
        // and the delete. Say so instead of reporting a deletion that did not happen.
        if (deleted === 0) throw new HttpError(409, 'This prompt changed while you were deleting it. Reload and try again.');
        return { deleted };
      });
    }
    if (req.method === 'GET' && path === '/scores') {
      const bucket = q.get('bucket') ?? 'day';
      if (bucket !== 'day' && bucket !== 'week') throw new HttpError(400, `Unknown bucket "${bucket}"`);
      const from = since(q.get('since'), '30d')!;
      return withStore((s) => scoreSeries(s.listEvents({ since: from }), bucket, new Date(from), now()));
    }
    if (req.method === 'GET' && path === '/mistakes') {
      return withStore((s) => mistakes(s.listEvents({ since: since(q.get('since')) })));
    }
    if (req.method === 'GET' && path === '/digest') {
      const at = now();
      const from = new Date(since(q.get('since'), '24h', at)!);
      let prevFrom: string;
      try {
        prevFrom = previousFrom(from, at);
      } catch (err) {
        throw new HttpError(400, (err as Error).message);
      }
      return withStore((s) => digest(s.listEvents({ since: prevFrom }), from, at, (opts.digestExtras ?? digestExtras)(s)));
    }
    if (req.method === 'GET' && path === '/suggestions') {
      return withStore((s): Suggestions => {
        let profile = EMPTY_PROFILE;
        try {
          profile = buildProfile(opts.repo);
        } catch {
          // Generic project: only review-based suggestions.
        }
        refreshRuleSuggestions(s, opts.repo, profile, now());
        const order = { pending: 0, approved: 1, rejected: 2 };
        return { items: s.listSuggestions().sort((a, b) => order[a.status] - order[b.status] || b.id - a.id) };
      });
    }
    const decide = /^\/suggestions\/(\d+)\/(approve|reject)$/.exec(path);
    if (req.method === 'POST' && decide) {
      return withStore((s): DecideResult => {
        const id = Number(decide[1]);
        const found = s.getSuggestion(id);
        if (!found) throw new HttpError(404, 'No such suggestion');
        if (found.status !== 'pending') throw new HttpError(409, `Already ${found.status}`);
        // Another window or the CLI can decide it between the check above and this decision.
        const changed = () => new HttpError(409, 'This suggestion was decided somewhere else. Reload to see it.');
        if (decide[2] === 'reject') {
          if (!s.decideSuggestion(id, 'rejected', now())) throw changed();
          return { status: 'rejected' };
        }
        const r = approve(s, opts.repo, id, now());
        if (r === 'not-pending') throw changed();
        return { status: r === 'already-in-file' ? 'already-in-file' : 'approved' };
      });
    }
    if (req.method === 'GET' && path === '/review') {
      return withStore((s): LatestReview => {
        const latest = s.latestReview();
        return { latest: latest && { createdAt: latest.createdAt, summary: latest.summary, hints: s.latestHints(10, latest.id).map(({ text, promptIds }) => ({ text, promptIds })) } };
      });
    }
    if (req.method === 'GET' && path === '/repos') {
      const state = new StateStore(opts.statePath);
      let repos: string[];
      try {
        repos = state.allRepos();
      } finally {
        state.close();
      }
      if (!repos.includes(opts.repo)) repos.push(opts.repo);
      const items: Repos['items'] = repos.sort().map((repo) => {
        if (!isInitialized(repo)) return { repo, current: repo === opts.repo, initialized: false, prompts: 0, averageScore: 0 };
        const store = new Store(repoDbPath(repo));
        try {
          const o = overview(repo, store.listEvents(), 0);
          return { repo, current: repo === opts.repo, initialized: true, prompts: o.prompts, averageScore: o.averageScore };
        } finally {
          store.close();
        }
      });
      return { items };
    }
    throw new HttpError(404, 'Not found');
  }

  function serveStatic(res: ServerResponse, pathname: string): void {
    if (!opts.staticDir || !existsSync(opts.staticDir)) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('The dashboard UI is not built. Run `pnpm build` in the askright repo.\n');
      return;
    }
    const root = normalize(opts.staticDir);
    let file = normalize(join(root, decodeURIComponent(pathname)));
    if (file !== root && !file.startsWith(root + sep)) {
      res.writeHead(403).end();
      return;
    }
    // Client-side routes fall back to index.html.
    if (!existsSync(file) || statSync(file).isDirectory()) file = join(root, 'index.html');
    res.writeHead(200, {
      'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
      'x-content-type-options': 'nosniff',
      'cache-control': file.endsWith('index.html') ? 'no-store' : 'public, max-age=3600',
    });
    res.end(readFileSync(file));
  }

  const server = createServer((req, res) => {
    try {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      const host = req.headers.host ?? '';
      if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) throw new HttpError(403, 'Forbidden host');

      const url = new URL(req.url ?? '/', `http://${host}`);
      if (url.pathname === '/config.json') {
        const config: DashboardConfig = { mode: 'local', apiBase: '' };
        send(res, 200, config);
        return;
      }
      if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
        const given = req.headers['x-askright-token'];
        if (typeof given !== 'string' || !sameToken(given, token)) throw new HttpError(401, 'Missing or wrong dashboard token');
        send(res, 200, api(req, url));
        return;
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Method not allowed');
      serveStatic(res, url.pathname);
    } catch (err) {
      if (err instanceof HttpError) send(res, err.status, { error: err.message });
      else send(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
  });
  return { server, token };
}
