/**
 * The wire contract between the askright CLI, the team server (packages/server) and the team dashboard.
 * Spec §8. The server imports this module as `askright/team`, so keep it free of Node-only imports
 * other than zod.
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
import { z } from 'zod';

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
export const RepoSlug = z
  .string()
  .regex(/^[a-z0-9-]+\/[a-z0-9._-]+$/, 'repo must be "owner/name" in lowercase');

const Counts = z.record(z.string().max(100), z.number().int().nonnegative());

/** One UTC day of one developer's activity in one repo. */
export const DaySummary = z.object({
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  prompts: z.number().int().nonnegative(),
  /** Sum of weakness scores; average = scoreSum / prompts. */
  scoreSum: z.number().int().nonnegative(),
  /** Prompts with a weakness score above 0 (same definition as the local Overview.toImprove). */
  toImprove: z.number().int().nonnegative(),
  /** Finding counts by rule id. */
  findings: Counts,
  /** Prompt counts by agent. */
  agents: Counts,
  /**
   * Token usage, counts only (the local Overview.usage, per day). Left out when no prompt that day has recorded usage,
   * and by older clients. `usagePrompts` counts the prompts with usage.
   */
  usagePrompts: z.number().int().nonnegative().optional(),
  tokens: z.number().int().nonnegative().optional(),
  correctionTokens: z.number().int().nonnegative().optional(),
});
export type DaySummary = z.infer<typeof DaySummary>;

const TokenUsage = z.object({
  input: z.number().int().nonnegative(),
  output: z.number().int().nonnegative(),
  cacheWrite: z.number().int().nonnegative(),
  cacheRead: z.number().int().nonnegative(),
});

/** A prompt shared in `share` mode: redacted, names removed (§8.3). */
export const SharedPrompt = z.object({
  id: z.string().min(1).max(64),
  timestamp: z.string().datetime({ offset: true }),
  agent: z.string().max(40),
  text: z.string().max(20_000),
  followUps: z.array(z.string().max(20_000)).max(50),
  outcome: z.string().max(20),
  score: z.number().int().nonnegative(),
  findings: z
    .array(z.object({ ruleId: z.string().max(100), severity: z.string().max(10), message: z.string().max(1000), evidence: z.string().max(1000) }))
    .max(50),
  /** Tokens the agent used: first answer, then corrections. Numbers only; older clients leave it out. */
  usage: z.object({ first: TokenUsage, corrections: TokenUsage }).optional(),
});
export type SharedPrompt = z.infer<typeof SharedPrompt>;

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
export const SyncRequest = z.object({
  repo: RepoSlug,
  developerId: z.string().regex(/^[a-z0-9-]{8,64}$/),
  mode: z.enum(['private', 'share']),
  deleteAll: z.boolean().default(false),
  days: z.array(DaySummary).max(3700),
  prompts: z.array(SharedPrompt).max(2000),
  deletedPromptIds: z.array(z.string().max(64)).max(100_000),
  candidates: z.array(z.object({ line: z.string().min(1).max(300).regex(/^[^\r\n]*$/, 'must be a single line'), reason: z.string().max(500) })).max(100),
  /**
   * When the client read the state this request is built from. The server refuses a share request whose snapshot is
   * older than a private request it already applied for the same developer (409), so a delayed upload can't bring
   * prompt text back after the developer went private. Older CLIs leave it out.
   */
  snapshotAt: z.string().datetime({ offset: true }).optional(),
});
export type SyncRequest = z.input<typeof SyncRequest>;
export interface SyncResponse {
  storedPrompts: number;
  deletedPrompts: number;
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
