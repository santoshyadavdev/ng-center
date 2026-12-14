// Copy of packages/askright/src/dashboard/api.ts (the source of truth).
// Keep these types in sync with that file: change both together.

/**
 * JSON contract between `askright dashboard` (local) or the team server, and the Angular dashboard.
 * The dashboard keeps its own copy of these types in packages/dashboard/src/app/api.types.ts; keep both in sync.
 *
 * Local mode: every /api request must carry the header `X-Askright-Token: <token>`, where the token comes from
 * GET /config.json. Requests with another Host than 127.0.0.1:<port> or localhost:<port> are refused.
 */

export type Mode = 'local' | 'team';

/** GET /config.json */
export interface DashboardConfig {
  mode: Mode;
  /** Prefix for API calls, '' when the API is served by the same origin. */
  apiBase: string;
  /** Local mode only. */
  token?: string;
}

export interface ApiFinding {
  ruleId: string;
  severity: 'info' | 'warn';
  message: string;
  evidence: string;
  /** How to ask better; '' if the rule has no guidance. */
  guidance: string;
}

export interface ApiPrompt {
  id: string;
  /** First 8 characters, as shown by `askright report`. */
  shortId: string;
  agent: 'claude-code' | 'copilot' | 'cursor' | 'codex';
  sessionId: string;
  timestamp: string;
  repo: string | null;
  text: string;
  followUps: string[];
  outcome: 'accepted' | 'retried' | 'abandoned' | 'pending';
  /** Times the developer stopped the agent or rejected one of its actions. Missing means none. */
  interruptions?: number;
  /** Weakness score: higher means more worth improving. 0 = nothing to improve. */
  score: number;
  findings: ApiFinding[];
  /** A better way to write this prompt, from the latest `/askright:review` that suggested one. Local dashboard only. */
  rewrite?: string;
  /** Tokens the agent used on this prompt: its first answer, then corrections. Missing when the logs have none. */
  usage?: ApiPromptUsage;
}

/** Token counts plus their cost in US dollars at API prices (null: the model has no known price, e.g. Codex). */
export interface ApiTokenUsage {
  input: number;
  output: number;
  cacheWrite: number;
  cacheRead: number;
  costUsd: number | null;
}

export interface ApiPromptUsage {
  first: ApiTokenUsage;
  corrections: ApiTokenUsage;
}

/** Usage summed over prompts. `costUsd` adds up the prompts that have a price; `unpriced` counts the rest. */
export interface ApiUsageTotals {
  /** Prompts with recorded usage. */
  prompts: number;
  tokens: number;
  costUsd: number;
  correctionTokens: number;
  correctionCostUsd: number;
  unpriced: number;
}

/** GET /api/overview */
export interface Overview {
  repo: string;
  prompts: number;
  deleted: number;
  /** Prompts with a score above 0. */
  toImprove: number;
  averageScore: number;
  lastPromptAt: string | null;
  byAgent: Record<string, number>;
  /** Missing when no prompt has recorded usage (and on the team server). */
  usage?: ApiUsageTotals;
}

/**
 * GET /api/prompts?q=&agent=&since=&sort=recent|score&limit=50&offset=0
 * `q` is full-text search over prompt and follow-up text (prefix match on the last word).
 * `since` is an ISO date or Nd / Nh.
 */
export interface PromptPage {
  total: number;
  items: ApiPrompt[];
}

/** DELETE /api/prompts/:id  and  DELETE /api/prompts?all=1 */
export interface DeleteResult {
  deleted: number;
}

/** GET /api/scores?bucket=day|week&since=30d  (oldest first; buckets with no prompts are included with 0) */
export interface ScoreSeries {
  bucket: 'day' | 'week';
  points: Array<{ start: string; prompts: number; averageScore: number }>;
}

/** GET /api/mistakes?since=  (most frequent first) */
export interface Mistakes {
  items: Array<{ ruleId: string; severity: 'info' | 'warn'; count: number; guidance: string; example: string }>;
}

/** GET /api/repos: in local mode, the repos this machine has captured prompts for. */
export interface Repos {
  items: Array<{ repo: string; current: boolean; initialized: boolean; prompts: number; averageScore: number }>;
}

/** GET /api/digest?since=24h */
export interface Digest {
  from: string;
  to: string;
  prompts: number;
  averageScore: number;
  previous: { prompts: number; averageScore: number };
  /** Lower scores are better. 'no-data' when either window has no prompts. */
  trend: 'better' | 'worse' | 'same' | 'no-data';
  topMistakes: Array<{ ruleId: string; count: number; guidance: string }>;
  /** Filled by /askright:review (milestone 4). */
  hints: Array<{ text: string; createdAt: string }>;
  /** AGENTS.md lines waiting for approval (milestone 4). */
  pendingSuggestions: number;
}

/** Error body for any non-2xx response. */
export interface ApiError {
  error: string;
}

/** Milestone 4. GET /api/suggestions (pending first, then decided; rule-based suggestions are refreshed first) */
export interface ApiSuggestion {
  id: number;
  line: string;
  reason: string;
  source: 'review' | 'rule';
  ruleId: string | null;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
  decidedAt: string | null;
}
export interface Suggestions {
  items: ApiSuggestion[];
}

/** POST /api/suggestions/:id/approve (writes the line to AGENTS.md)  and  POST /api/suggestions/:id/reject */
export interface DecideResult {
  status: 'approved' | 'already-in-file' | 'rejected';
}

/** GET /api/review: the latest /askright:review result, or null if none yet. */
export interface LatestReview {
  latest: { createdAt: string; summary: string; hints: Array<{ text: string; promptIds: string[] }> } | null;
}

// ---------------------------------------------------------------------------------------------
// Team mode. Copy of the dashboard-facing parts of packages/askright/src/team/protocol.ts (the source
// of truth). In team mode every /api/... call above also carries `?repo=owner/name` and
// `Authorization: Bearer <session token>`; the routes below live under /api/v1/.

/** GET /api/v1/meta, no auth. */
export interface ServerMeta {
  version: string;
  minCliVersion: string;
  githubClientId: string;
  orgs: string[];
  scopes: string[];
}

/** POST /api/v1/auth/exchange (GitHub web flow). redirectUri's origin must be allowed by the server. */
export interface AuthExchangeRequest {
  code: string;
  redirectUri: string;
}

/** The exchange answer. `token` starts with `ngs_`. DELETE /api/v1/auth/session ends it. */
export interface AuthSession {
  token: string;
  login: string;
  expiresAt: string;
}

/** GET /api/v1/repos: the repos on the team server the caller may see. */
export interface TeamRepos {
  items: Array<{ repo: string; developers: number; prompts: number; averageScore: number; lastActivity: string | null }>;
}

/** Team mode answer to POST /api/suggestions/:id/approve (opens a PR as the approving user) and /reject. */
export interface TeamDecideResult {
  status: 'pr-opened' | 'already-in-file' | 'rejected';
  url?: string;
}
