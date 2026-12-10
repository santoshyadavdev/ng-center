import { createHash } from 'node:crypto';
import { weaknessScore } from '../report/score.js';
import type { StoredEvent, Store } from '../store/index.js';
import type { DaySummary, SharedPrompt, SyncRequest } from './protocol.js';
import { removeNames } from './names.js';

/** Most prompts in one request; the rest go in the next request of the same sync. */
export const MAX_PROMPTS_PER_REQUEST = 2000;

export function daySummaries(events: StoredEvent[]): DaySummary[] {
  const days = new Map<string, DaySummary>();
  for (const e of events) {
    const day = new Date(e.timestamp).toISOString().slice(0, 10);
    let d = days.get(day);
    if (!d) days.set(day, (d = { day, prompts: 0, scoreSum: 0, toImprove: 0, findings: {}, agents: {} }));
    const score = weaknessScore(e);
    d.prompts++;
    d.scoreSum += score;
    if (score > 0) d.toImprove++;
    d.agents[e.agent] = (d.agents[e.agent] ?? 0) + 1;
    for (const f of e.findings) d.findings[f.ruleId] = (d.findings[f.ruleId] ?? 0) + 1;
  }
  return [...days.values()].sort((a, b) => a.day.localeCompare(b.day));
}

export function sharedPrompt(e: StoredEvent, names: string[]): SharedPrompt {
  return {
    id: e.id,
    timestamp: e.timestamp,
    agent: e.agent,
    text: removeNames(e.text, names),
    followUps: e.followUps.slice(0, 50).map((t) => removeNames(t, names)),
    outcome: e.outcome,
    score: weaknessScore(e),
    findings: e.findings.slice(0, 50).map((f) => ({ ruleId: f.ruleId, severity: f.severity, message: removeNames(f.message, names), evidence: removeNames(f.evidence, names) })),
  };
}

const hash = (p: SharedPrompt) => createHash('sha256').update(JSON.stringify(p)).digest('hex').slice(0, 32);

export interface SyncBatch {
  request: SyncRequest;
  /** Record these after the server accepts the request. */
  sent: Array<{ id: string; hash: string }>;
  removed: string[];
  /** More prompts are waiting for another request. */
  more: boolean;
}

/**
 * The next request to send. Day summaries are always a full snapshot. In share mode, prompts the server doesn't have
 * yet (or has in an older form) are sent, and prompts it has but this database no longer has are deleted. In private
 * mode no prompt text is sent and the server drops everything it holds from this developer.
 * Pending prompts (still being answered) are left out until they are final.
 */
export function nextBatch(store: Store, opts: { repo: string; developerId: string; mode: 'private' | 'share'; names: string[] }): SyncBatch {
  // Oldest first, so a sync split over several requests sends history in order.
  const events = store
    .listEvents()
    .filter((e) => e.outcome !== 'pending')
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp) || a.id.localeCompare(b.id));
  const synced = store.syncedHashes();
  const present = new Set(events.map((e) => e.id));
  const removed = [...synced.keys()].filter((id) => opts.mode === 'private' || !present.has(id));
  const prompts: SharedPrompt[] = [];
  const sent: SyncBatch['sent'] = [];
  let more = false;
  if (opts.mode === 'share') {
    for (const e of events) {
      const p = sharedPrompt(e, opts.names);
      const h = hash(p);
      if (synced.get(e.id) === h) continue;
      if (prompts.length === MAX_PROMPTS_PER_REQUEST) {
        more = true;
        break;
      }
      prompts.push(p);
      sent.push({ id: e.id, hash: h });
    }
  }
  const candidates = [...store.listSuggestions('pending'), ...store.listSuggestions('approved')]
    .slice(0, 100)
    .map((s) => ({ line: s.line.slice(0, 300), reason: s.reason.slice(0, 500) }));
  return {
    request: {
      repo: opts.repo,
      developerId: opts.developerId,
      mode: opts.mode,
      deleteAll: false,
      days: daySummaries(events),
      prompts,
      deletedPromptIds: removed,
      candidates,
    },
    sent,
    removed,
    more,
  };
}
