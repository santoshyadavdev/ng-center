/**
 * The wire contract between the askright CLI, the team server (packages/server) and the team dashboard.
 * Spec §8. The server imports this module as `askright/team`, so keep it free of Node-only imports
 * other than valibot.
 *
 * Authentication: every /api call carries `Authorization: Bearer <token>`. The token is either
 *  - a GitHub OAuth user token (the CLI, after `askright login` with the GitHub device flow), or
 *  - a dashboard session token starting with `ngs_` (the team dashboard, after the GitHub web flow).
 * The server resolves both to a GitHub user and checks org membership (ASKRIGHT_GITHUB_ORGS) and access
 * to the repo named in the request (GET /repos/{owner}/{repo} → permissions.pull), caching for 5 minutes.
 * The repo's owner must be one of ASKRIGHT_GITHUB_ORGS.
 *
 * CLI requests also send `X-Askright-Version`. Below the server's minimum it answers 426 with ApiErrorBody
 * including `minCliVersion`.
 */
import * as v from 'valibot';
import { notArray } from '../util/schema.js';

export const VERSION_HEADER = 'x-askright-version';
export const SESSION_PREFIX = 'ngs_';
/** GitHub OAuth scopes: membership checks (read:org) and private repo access plus opening PRs (repo). */
export const GITHUB_SCOPES = ['read:org', 'repo'] as const;

export interface ApiErrorBody {
  error: string;
  minCliVersion?: string;
}

/** GET /api/v1/meta, no auth. */
export interface ServerMeta {
  version: string;
  minCliVersion: string;
  githubClientId: string;
  orgs: string[];
  scopes: string[];
}

/** "owner/name", lowercase. */
export const RepoSlug = v.pipe(v.string(), v.regex(/^[a-z0-9-]+\/[a-z0-9._-]+$/, 'repo must be "owner/name" in lowercase'));

/**
 * An ISO 8601 time with `Z` or an offset: `2026-12-17T10:00Z`, `…T10:00:00.123+05:30`, `…T10:00:00+0530`.
 * Impossible dates (Feb 30, Feb 29 outside leap years) fail. The same strings that zod's `datetime({ offset: true })`
 * accepted before the move to valibot, so clients and servers of either version agree; valibot's own `isoTimestamp()`
 * accepts a different set.
 */
export const IsoTimestamp = v.pipe(
  v.string(),
  v.regex(
    /^((\d\d[2468][048]|\d\d[13579][26]|\d\d0[48]|[02468][048]00|[13579][26]00)-02-29|\d{4}-((0[13578]|1[02])-(0[1-9]|[12]\d|3[01])|(0[469]|11)-(0[1-9]|[12]\d|30)|02-(0[1-9]|1\d|2[0-8])))T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/,
    'must be an ISO time with Z or an offset',
  ),
);

const Int = v.pipe(v.number(), v.integer(), v.minValue(0));
const Str = (max: number) => v.pipe(v.string(), v.maxLength(max));
const Counts = notArray(v.record(Str(100), Int));

/** One UTC day of one developer's activity in one repo. */
export const DaySummary = v.object({
  day: v.pipe(v.string(), v.regex(/^\d{4}-\d{2}-\d{2}$/)),
  prompts: Int,
  /** Sum of weakness scores; average = scoreSum / prompts. */
  scoreSum: Int,
  /** Prompts with a weakness score above 0 (same definition as the local Overview.toImprove). */
  toImprove: Int,
  /** Finding counts by rule id. */
  findings: Counts,
  /** Prompt counts by agent. */
  agents: Counts,
  /**
   * Token usage, counts only (the local Overview.usage, per day). Left out when no prompt that day has recorded usage,
   * and by older clients. `usagePrompts` counts the prompts with usage.
   */
  usagePrompts: v.optional(Int),
  tokens: v.optional(Int),
  correctionTokens: v.optional(Int),
});
export type DaySummary = v.InferOutput<typeof DaySummary>;

const TokenUsage = v.object({ input: Int, output: Int, cacheWrite: Int, cacheRead: Int });

/** A prompt shared in `share` mode: redacted, names removed (§8.3). */
export const SharedPrompt = v.object({
  id: v.pipe(v.string(), v.minLength(1), v.maxLength(64)),
  timestamp: IsoTimestamp,
  agent: Str(40),
  text: Str(20_000),
  followUps: v.pipe(v.array(Str(20_000)), v.maxLength(50)),
  outcome: Str(20),
  score: Int,
  findings: v.pipe(
    v.array(v.object({ ruleId: Str(100), severity: Str(10), message: Str(1000), evidence: Str(1000) })),
    v.maxLength(50),
  ),
  /** Tokens the agent used: first answer, then corrections. Numbers only; older clients leave it out. */
  usage: v.optional(v.object({ first: TokenUsage, corrections: TokenUsage })),
});
export type SharedPrompt = v.InferOutput<typeof SharedPrompt>;

/**
 * POST /api/v1/sync: one developer's state for one repo.
 * - `days` is a full snapshot and replaces everything the server holds for (repo, developerId).
 * - `mode: 'private'` makes the server delete every prompt it holds from (repo, developerId); `prompts` must be []
 *   (400 otherwise). Each day may appear once in `days` (400 otherwise).
 * - `prompts` are new or changed since the last successful sync (upserted by (repo, id)).
 * - `deletedPromptIds` were removed locally since the last sync.
 * - `deleteAll: true` removes everything from (repo, developerId) first (after `askright delete --all`).
 * - `candidates` are the developer's pending or approved local AGENTS.md lines, sent in share mode only (private
 *    mode sends []) with names removed and reasons empty. Lines that two or more developers of a repo have in common
 *    become team suggestions (§8.5).
 */
export const SyncRequest = v.object({
  repo: RepoSlug,
  developerId: v.pipe(v.string(), v.regex(/^[a-z0-9-]{8,64}$/)),
  mode: v.picklist(['private', 'share']),
  deleteAll: v.optional(v.boolean(), false),
  days: v.pipe(v.array(DaySummary), v.maxLength(3700)),
  prompts: v.pipe(v.array(SharedPrompt), v.maxLength(2000)),
  deletedPromptIds: v.pipe(v.array(Str(64)), v.maxLength(100_000)),
  candidates: v.pipe(
    v.array(
      v.object({
        line: v.pipe(v.string(), v.minLength(1), v.maxLength(300), v.regex(/^[^\r\n]*$/, 'must be a single line')),
        reason: Str(500),
      }),
    ),
    v.maxLength(100),
  ),
  /**
   * When the client read the state this request is built from. The server refuses a share request whose snapshot is
   * older than a private request it already applied for the same developer (409), so a delayed upload can't bring
   * prompt text back after the developer went private. Older CLIs leave it out.
   */
  snapshotAt: v.optional(IsoTimestamp),
});
/** What a client sends (`deleteAll` may be left out). */
export type SyncRequest = v.InferInput<typeof SyncRequest>;
/** A sync request after `check`: defaults applied. */
export type ParsedSyncRequest = v.InferOutput<typeof SyncRequest>;

export interface SyncResponse {
  storedPrompts: number;
  deletedPrompts: number;
  /**
   * Ids of the prompts the server stored. A prompt another developer already owns on the server is left out, so the
   * client sends it again later instead of treating it as delivered. Servers before 0.4 leave this out.
   */
  storedPromptIds?: string[];
}

/** GET /api/v1/names?repo=owner/name → logins and display names of the repo owner's org members, for name removal. */
export interface NamesResponse {
  names: string[];
}

/**
 * POST /api/v1/auth/exchange (dashboard web flow): body { code, redirectUri }; redirectUri's origin must be allowed.
 * 400 bad body, origin not allowed or a #fragment; 401 GitHub rejected the code; 403 not an active member of a
 * configured org; 502 GitHub unreachable. On every route an unknown or expired session is 401; 403 is only for
 * membership or repo access.
 *
 * DELETE /api/v1/auth/session (session bearer) signs out: 204, also when already gone.
 * CORS: every route answers preflight for ASKRIGHT_ALLOWED_ORIGINS (headers authorization, content-type,
 * x-askright-version; methods GET, POST, DELETE). A request whose Origin isn't allowed gets 403; no Origin (CLI) passes.
 */
export interface AuthExchangeRequest {
  code: string;
  redirectUri: string;
}
export interface AuthSession {
  token: string;
  login: string;
  expiresAt: string;
}

/** POST /api/v1/auth/refresh (CLI, for expiring GitHub tokens): the server holds the client secret. */
export interface AuthRefreshRequest {
  refreshToken: string;
}
export interface GitHubTokens {
  accessToken: string;
  refreshToken?: string;
  /** ISO time the access token expires, if it does. */
  expiresAt?: string;
}

/** GET /api/v1/repos → the repos on this server the caller may see. */
export interface TeamRepos {
  /** lastActivity: the last UTC day with prompts, YYYY-MM-DD. */
  items: Array<{ repo: string; developers: number; prompts: number; averageScore: number; lastActivity: string | null }>;
}

/**
 * Team dashboard data: the same shapes as the local dashboard (src/dashboard/api.ts), at the same paths under
 * /api/, with `?repo=owner/name` added:
 *   GET /api/overview, /api/prompts (shared prompts only), /api/scores, /api/mistakes, /api/digest, /api/suggestions
 *   GET /api/repos (TeamRepos-like, mapped onto Repos: `repo` is "owner/name", `current` false, `initialized` true;
 *     ignores ?repo=)
 * Prompt items: shortId = first 8 chars of id, sessionId = '' (never real, so viewers can't group by developer),
 * repo = the slug. Suggestions: source 'review', ruleId null, reason "Suggested by N developers", plus prUrl;
 * already-in-file marks a suggestion approved without a PR.
 *   POST /api/suggestions/:id/approve → TeamDecideResult   (opens a PR as the approving user)
 *   POST /api/suggestions/:id/reject  → { status: 'rejected' }
 * DELETE is not available in team mode: developers delete locally and the deletion syncs (§7.3).
 * Overview.deleted is always 0 in team mode.
 */
export interface TeamDecideResult {
  status: 'pr-opened' | 'already-in-file' | 'rejected';
  url?: string;
}

/** Where a value failed one of these schemas: `path` is dotted (`days.0.day`), '' for the value itself. */
export interface CheckIssue {
  path: string;
  message: string;
}

/**
 * Check a value against one of these schemas, so the server needn't import valibot itself.
 * Returns the parsed value (defaults applied, unknown keys dropped) or every issue found.
 */
export function check<S extends v.GenericSchema>(schema: S, input: unknown): { ok: true; value: v.InferOutput<S> } | { ok: false; issues: CheckIssue[] } {
  const r = v.safeParse(schema, input);
  return r.success ? { ok: true, value: r.output } : { ok: false, issues: r.issues.map((i) => ({ path: v.getDotPath(i) ?? '', message: i.message })) };
}
