import { weaknessScore } from '../report/score.js';
import { ruleById } from '../rules/index.js';
import type { StoredEvent } from '../store/index.js';
import { totalTokens } from '../core/index.js';
import type { ApiPrompt, ApiUsageTotals, Digest, Mistakes, Overview, ScoreSeries } from './api.js';

const round = (n: number) => Math.round(n * 100) / 100;
const average = (events: StoredEvent[]) => (events.length ? round(events.reduce((s, e) => s + weaknessScore(e), 0) / events.length) : 0);

/** `rewrite`: a better way to write the prompt, from `/askright:review`. */
export function toApiPrompt(e: StoredEvent, rewrite?: string): ApiPrompt {
  return {
    id: e.id,
    shortId: e.id.slice(0, 8),
    agent: e.agent,
    sessionId: e.sessionId,
    timestamp: e.timestamp,
    repo: e.repo,
    text: e.text,
    followUps: e.followUps,
    outcome: e.outcome,
    ...(e.interruptions ? { interruptions: e.interruptions } : {}),
    score: weaknessScore(e),
    findings: e.findings.map((f) => ({ ...f, guidance: ruleById(f.ruleId)?.guidance ?? '' })),
    ...(rewrite ? { rewrite } : {}),
    ...(e.usage ? { usage: e.usage } : {}),
  };
}

export function usageTotals(events: StoredEvent[]): ApiUsageTotals | undefined {
  const t: ApiUsageTotals = { prompts: 0, tokens: 0, costUsd: 0, correctionTokens: 0, correctionCostUsd: 0, unpriced: 0 };
  for (const e of events) {
    if (!e.usage) continue;
    const { first, corrections } = e.usage;
    t.prompts++;
    t.tokens += totalTokens(first) + totalTokens(corrections);
    t.correctionTokens += totalTokens(corrections);
    if (first.costUsd === null || corrections.costUsd === null) t.unpriced++;
    else {
      t.costUsd += first.costUsd + corrections.costUsd;
      t.correctionCostUsd += corrections.costUsd;
    }
  }
  return t.prompts ? { ...t, costUsd: round(t.costUsd), correctionCostUsd: round(t.correctionCostUsd) } : undefined;
}

export function overview(repo: string, events: StoredEvent[], deleted: number): Overview {
  const byAgent: Record<string, number> = {};
  for (const e of events) byAgent[e.agent] = (byAgent[e.agent] ?? 0) + 1;
  const usage = usageTotals(events);
  return {
    repo,
    prompts: events.length,
    deleted,
    toImprove: events.filter((e) => weaknessScore(e) > 0).length,
    averageScore: average(events),
    lastPromptAt: events.reduce<string | null>((max, e) => (max === null || e.timestamp > max ? e.timestamp : max), null),
    byAgent,
    ...(usage ? { usage } : {}),
  };
}

/** Start of the UTC day, or of the UTC week (Monday), containing `t`. */
export function bucketStart(t: Date, bucket: 'day' | 'week'): Date {
  const d = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()));
  if (bucket === 'week') d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d;
}

/** Average weakness score per bucket from `since` to `now`, oldest first, empty buckets included. */
export function scoreSeries(events: StoredEvent[], bucket: 'day' | 'week', since: Date, now: Date): ScoreSeries {
  const step = bucket === 'day' ? 86_400_000 : 7 * 86_400_000;
  const groups = new Map<number, StoredEvent[]>();
  for (const e of events) {
    const key = bucketStart(new Date(e.timestamp), bucket).getTime();
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  const points: ScoreSeries['points'] = [];
  for (let t = bucketStart(since, bucket).getTime(); t <= now.getTime(); t += step) {
    const group = groups.get(t) ?? [];
    points.push({ start: new Date(t).toISOString(), prompts: group.length, averageScore: average(group) });
  }
  return { bucket, points };
}

export function mistakes(events: StoredEvent[]): Mistakes {
  const byRule = new Map<string, { severity: 'info' | 'warn'; count: number; example: string }>();
  for (const e of events) {
    for (const f of e.findings) {
      const entry = byRule.get(f.ruleId) ?? { severity: f.severity, count: 0, example: f.evidence };
      entry.count++;
      byRule.set(f.ruleId, entry);
    }
  }
  return {
    items: [...byRule.entries()]
      .map(([ruleId, v]) => ({ ruleId, ...v, guidance: ruleById(ruleId)?.guidance ?? '' }))
      .sort((a, b) => b.count - a.count || a.ruleId.localeCompare(b.ruleId)),
  };
}

export interface DigestExtras {
  hints?: Digest['hints'];
  pendingSuggestions?: number;
}

/** Compare the window [now - span, now] with the window before it. `events` must cover both windows. */
export function digest(events: StoredEvent[], from: Date, now: Date, extras: DigestExtras = {}): Digest {
  const span = now.getTime() - from.getTime();
  const prevFrom = new Date(from.getTime() - span).toISOString();
  const fromIso = from.toISOString();
  const nowIso = now.toISOString();
  const current = events.filter((e) => e.timestamp >= fromIso && e.timestamp <= nowIso);
  const previous = events.filter((e) => e.timestamp >= prevFrom && e.timestamp < fromIso);
  const cur = average(current);
  const prev = average(previous);
  const trend = !current.length || !previous.length ? 'no-data' : cur < prev ? 'better' : cur > prev ? 'worse' : 'same';
  return {
    from: fromIso,
    to: nowIso,
    prompts: current.length,
    averageScore: cur,
    previous: { prompts: previous.length, averageScore: prev },
    trend,
    topMistakes: mistakes(current)
      .items.slice(0, 5)
      .map(({ ruleId, count, guidance }) => ({ ruleId, count, guidance })),
    hints: extras.hints ?? [],
    pendingSuggestions: extras.pendingSuggestions ?? 0,
  };
}
