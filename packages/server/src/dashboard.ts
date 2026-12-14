/**
 * Team dashboard data: the local dashboard's shapes (askright src/dashboard/api.ts), computed from day_summaries
 * (all developers) and shared prompts. Never selects developer_id or uploader_login into a response.
 *
 * Day summaries only know UTC days, so:
 *  - `since` filters (overview has none; scores, mistakes) include the whole UTC day that contains `since`;
 *  - the digest counts a day in a window when the day's start (00:00 UTC) lies in it. The current window is
 *    [from, now] and the previous one [from - span, from), so each day is counted once and both windows have
 *    the same length.
 */
import { RULE_INFO } from 'askright/team';
import type { Queryable } from './db/db.js';

const round = (n: number) => Math.round(n * 100) / 100;
const avg = (scoreSum: number, prompts: number) => (prompts ? round(scoreSum / prompts) : 0);

const DAY = 86_400_000;
const dayOf = (t: Date) => t.toISOString().slice(0, 10);
/** First UTC day whose 00:00 is at or after `t`. */
const ceilDay = (t: Date) => {
  const floor = Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate());
  return dayOf(new Date(floor === t.getTime() ? floor : floor + DAY));
};

/** Start of the UTC day, or of the UTC week (Monday), containing `t`. Same rule as the local dashboard. */
export function bucketStart(t: Date, bucket: 'day' | 'week'): Date {
  const d = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()));
  if (bucket === 'week') d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d;
}

interface Range {
  /** Inclusive 'YYYY-MM-DD'. */
  from?: string;
  /** Exclusive 'YYYY-MM-DD'. */
  to?: string;
}

function rangeSql(range: Range, params: unknown[]): string {
  let sql = '';
  if (range.from) sql += ` AND day >= $${params.push(range.from)}::date`;
  if (range.to) sql += ` AND day < $${params.push(range.to)}::date`;
  return sql;
}

async function totals(db: Queryable, repo: string, range: Range = {}) {
  const params: unknown[] = [repo];
  const where = rangeSql(range, params);
  const [row] = await db.query<{ prompts: number; score_sum: number; to_improve: number; last_day: string | null }>(
    `SELECT coalesce(sum(prompts), 0)::int AS prompts, coalesce(sum(score_sum), 0)::int AS score_sum,
            coalesce(sum(to_improve), 0)::int AS to_improve, max(day) FILTER (WHERE prompts > 0)::text AS last_day
     FROM day_summaries WHERE repo = $1${where}`,
    params,
  );
  return row!;
}

/** Sum a jsonb counts column (findings or agents) over the range. */
async function counts(db: Queryable, repo: string, column: 'findings' | 'agents', range: Range = {}): Promise<Array<{ key: string; count: number }>> {
  const params: unknown[] = [repo];
  const where = rangeSql(range, params);
  return db.query<{ key: string; count: number }>(
    `SELECT e.key, sum(e.value::int)::int AS count
     FROM day_summaries, jsonb_each_text(${column}) AS e
     WHERE repo = $1${where}
     GROUP BY e.key HAVING sum(e.value::int) > 0
     ORDER BY count DESC, e.key`,
    params,
  );
}

/** Token usage over every developer's summaries, in the local Overview.usage shape. Undefined when none was synced. */
async function usageTotals(db: Queryable, repo: string) {
  const [row] = await db.query<{ prompts: number; tokens: number; correction_tokens: number }>(
    `SELECT coalesce(sum(usage_prompts), 0)::int AS prompts, coalesce(sum(tokens), 0)::float8 AS tokens,
            coalesce(sum(correction_tokens), 0)::float8 AS correction_tokens
     FROM day_summaries WHERE repo = $1`,
    [repo],
  );
  if (!row?.prompts) return undefined;
  return {
    prompts: row.prompts,
    tokens: Number(row.tokens),
    correctionTokens: Number(row.correction_tokens),
  };
}

export async function teamOverview(db: Queryable, repo: string) {
  const t = await totals(db, repo);
  const byAgent: Record<string, number> = {};
  for (const { key, count } of await counts(db, repo, 'agents')) byAgent[key] = count;
  // Summaries only know the day; a shared prompt gives the exact time when there is one from that day or later.
  const [latest] = await db.query<{ ts: string | null }>('SELECT askright_iso(max(timestamp)) AS ts FROM prompts WHERE repo = $1', [repo]);
  let lastPromptAt = t.last_day ? `${t.last_day}T00:00:00.000Z` : null;
  if (latest?.ts && (lastPromptAt === null || latest.ts > lastPromptAt)) lastPromptAt = latest.ts;
  const usage = await usageTotals(db, repo);
  return {
    repo,
    prompts: t.prompts,
    deleted: 0,
    toImprove: t.to_improve,
    averageScore: avg(t.score_sum, t.prompts),
    lastPromptAt,
    byAgent,
    ...(usage ? { usage } : {}),
  };
}

export async function teamScores(db: Queryable, repo: string, bucket: 'day' | 'week', since: Date, now: Date) {
  const rows = await db.query<{ day: string; prompts: number; score_sum: number }>(
    `SELECT day::text AS day, sum(prompts)::int AS prompts, sum(score_sum)::int AS score_sum
     FROM day_summaries WHERE repo = $1 AND day >= $2::date AND day <= $3::date GROUP BY day`,
    [repo, dayOf(since), dayOf(now)],
  );
  const step = bucket === 'day' ? DAY : 7 * DAY;
  const groups = new Map<number, { prompts: number; scoreSum: number }>();
  for (const r of rows) {
    const key = bucketStart(new Date(`${r.day}T00:00:00Z`), bucket).getTime();
    const g = groups.get(key) ?? { prompts: 0, scoreSum: 0 };
    g.prompts += r.prompts;
    g.scoreSum += r.score_sum;
    groups.set(key, g);
  }
  const points: Array<{ start: string; prompts: number; averageScore: number }> = [];
  for (let t = bucketStart(since, bucket).getTime(); t <= now.getTime(); t += step) {
    const g = groups.get(t) ?? { prompts: 0, scoreSum: 0 };
    points.push({ start: new Date(t).toISOString(), prompts: g.prompts, averageScore: avg(g.scoreSum, g.prompts) });
  }
  return { bucket, points };
}

/** Severity and a recent example per rule, from shared prompts in the range (if any were shared). */
async function ruleDetails(db: Queryable, repo: string, since: Date | undefined) {
  const params: unknown[] = [repo];
  const where = since ? ` AND timestamp >= $${params.push(dayOf(since))}::date` : '';
  const rows = await db.query<{ rule_id: string; severity: string; evidence: string }>(
    `SELECT DISTINCT ON (f->>'ruleId') f->>'ruleId' AS rule_id, f->>'severity' AS severity, coalesce(f->>'evidence', '') AS evidence
     FROM prompts, jsonb_array_elements(findings) AS f
     WHERE repo = $1${where}
     ORDER BY f->>'ruleId', timestamp DESC`,
    params,
  );
  return new Map(rows.map((r) => [r.rule_id, r]));
}

export async function teamMistakes(db: Queryable, repo: string, since: Date | undefined) {
  const items = await counts(db, repo, 'findings', since ? { from: dayOf(since) } : {});
  const details = await ruleDetails(db, repo, since);
  return {
    items: items.map(({ key, count }) => {
      const d = details.get(key);
      // Summaries carry no severity; 'warn' or 'info' come from a shared prompt when there is one.
      const info = RULE_INFO[key];
      const severity: 'info' | 'warn' = info?.severity ?? (d?.severity === 'warn' ? 'warn' : 'info');
      return { ruleId: key, severity, count, guidance: info?.guidance ?? '', example: d?.evidence ?? '' };
    }),
  };
}

export async function teamDigest(db: Queryable, repo: string, from: Date, now: Date) {
  const span = now.getTime() - from.getTime();
  const prevFrom = new Date(from.getTime() - span);
  const current: Range = { from: ceilDay(from), to: dayOf(new Date(bucketStart(now, 'day').getTime() + DAY)) };
  const previous: Range = { from: ceilDay(prevFrom), to: ceilDay(from) };
  const cur = await totals(db, repo, current);
  const prev = await totals(db, repo, previous);
  const curAvg = avg(cur.score_sum, cur.prompts);
  const prevAvg = avg(prev.score_sum, prev.prompts);
  const trend = !cur.prompts || !prev.prompts ? 'no-data' : curAvg < prevAvg ? 'better' : curAvg > prevAvg ? 'worse' : 'same';
  const top = (await counts(db, repo, 'findings', current)).slice(0, 5);
  const [pending] = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM team_suggestions WHERE repo = $1 AND status = 'pending'`, [repo]);
  return {
    from: from.toISOString(),
    to: now.toISOString(),
    prompts: cur.prompts,
    averageScore: curAvg,
    previous: { prompts: prev.prompts, averageScore: prevAvg },
    trend,
    topMistakes: top.map(({ key, count }) => ({ ruleId: key, count, guidance: RULE_INFO[key]?.guidance ?? '' })),
    hints: [],
    pendingSuggestions: pending?.n ?? 0,
  };
}

/** Repos with data, with totals. Callers filter by access. */
export async function repoTotals(db: Queryable) {
  return db.query<{ repo: string; developers: number; prompts: number; score_sum: number; last_day: string | null }>(
    `SELECT repo, count(DISTINCT developer_id)::int AS developers, sum(prompts)::int AS prompts, sum(score_sum)::int AS score_sum,
            max(day) FILTER (WHERE prompts > 0)::text AS last_day
     FROM day_summaries GROUP BY repo ORDER BY repo`,
  );
}

export const repoAverage = (r: { prompts: number; score_sum: number }) => avg(r.score_sum, r.prompts);

export interface PromptQuery {
  q?: string;
  agent?: string;
  since?: string;
  /** Only prompts with a score above 0. */
  improve?: boolean;
  sort: 'recent' | 'score';
  limit: number;
  offset: number;
}

/** Words of `q` as a tsquery: every word must match, the last one as a prefix. Null if `q` has no words. */
export function toTsQuery(q: string): string | null {
  const words = (q.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []).slice(0, 20);
  if (!words.length) return null;
  return words.map((w, i) => `'${w}'${i === words.length - 1 ? ':*' : ''}`).join(' & ');
}

export async function teamPrompts(db: Queryable, repo: string, query: PromptQuery) {
  const params: unknown[] = [repo];
  let where = 'repo = $1';
  if (query.agent) where += ` AND agent = $${params.push(query.agent)}`;
  if (query.since) where += ` AND timestamp >= $${params.push(query.since)}::timestamptz`;
  if (query.improve) where += ' AND score > 0';
  if (query.q !== undefined) {
    const ts = toTsQuery(query.q);
    if (ts) where += ` AND search @@ to_tsquery('simple', $${params.push(ts)})`;
  }
  const [count] = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM prompts WHERE ${where}`, params);
  const order = query.sort === 'score' ? 'score DESC, timestamp DESC, id' : 'timestamp DESC, id';
  const rows = await db.query<{ id: string; ts: string; agent: string; text: string; follow_ups: string[]; outcome: string; score: number; findings: Array<Record<string, string>>; usage: unknown }>(
    `SELECT id, askright_iso(timestamp) AS ts, agent, text, follow_ups, outcome, score, findings, usage
     FROM prompts WHERE ${where} ORDER BY ${order} LIMIT $${params.push(query.limit)} OFFSET $${params.push(query.offset)}`,
    params,
  );
  return {
    total: count?.n ?? 0,
    items: rows.map((r) => ({
      id: r.id,
      shortId: r.id.slice(0, 8),
      agent: r.agent,
      // Shared prompts carry no session id.
      sessionId: '',
      timestamp: r.ts,
      repo,
      text: r.text,
      followUps: r.follow_ups,
      outcome: r.outcome,
      score: r.score,
      findings: r.findings.map((f) => ({ ruleId: f.ruleId ?? '', severity: f.severity ?? 'info', message: f.message ?? '', evidence: f.evidence ?? '', guidance: RULE_INFO[f.ruleId ?? '']?.guidance ?? '' })),
      ...(r.usage ? { usage: r.usage } : {}),
    })),
  };
}

export async function teamSuggestions(db: Queryable, repo: string) {
  const rows = await db.query<{ id: number; line: string; developers: number; status: 'pending' | 'approved' | 'rejected'; created: string; decided: string | null; pr_url: string | null }>(
    `SELECT id, line, developers, status, askright_iso(created_at) AS created, askright_iso(decided_at) AS decided, pr_url
     FROM team_suggestions WHERE repo = $1
     ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END, id DESC`,
    [repo],
  );
  return {
    items: rows.map((r) => ({
      id: r.id,
      line: r.line,
      reason: `Suggested by ${r.developers} developers`,
      source: 'review' as const,
      ruleId: null,
      status: r.status,
      createdAt: r.created,
      decidedAt: r.decided,
      prUrl: r.pr_url,
    })),
  };
}
