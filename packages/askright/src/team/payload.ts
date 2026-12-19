import { createHash } from 'node:crypto';
import * as v from 'valibot';
import { totalTokens, type TokenUsage } from '../core/index.js';
import { weaknessScore } from '../report/score.js';
import type { StoredEvent, Store } from '../store/index.js';
import { IsoTimestamp, type DaySummary, type SharedPrompt, type SyncRequest } from './protocol.js';
import { removeNames } from './names.js';

/** Most prompts in one request; the rest go in the next request of the same sync. */
export const MAX_PROMPTS_PER_REQUEST = 2000;
/** SharedPrompt.text and followUps limit in protocol.ts. */
const MAX_TEXT = 20_000;
/** SyncRequest.deletedPromptIds limit in protocol.ts. */
const MAX_DELETED = 100_000;
/** Prompt JSON per request, below the server's 5 MB body limit with room for summaries and ids. */
const MAX_PROMPT_BYTES = 3_500_000;

/**
 * Events with a timestamp the server would reject (or `daySummaries` cannot turn into a day) are left out, so one bad
 * record can't block every sync, including the one that withdraws this developer's prompts after `privacy private`.
 */
export function hasValidTimestamp(e: { timestamp: string }): boolean {
  return v.is(IsoTimestamp, e.timestamp) && !Number.isNaN(Date.parse(e.timestamp));
}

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
    if (e.usage) addDayUsage(d, e.usage);
  }
  return [...days.values()].sort((a, b) => a.day.localeCompare(b.day));
}

/** Same totals as the local Overview.usage (dashboard/data.ts usageTotals), for one day. */
function addDayUsage(d: DaySummary, u: NonNullable<StoredEvent['usage']>): void {
  const corrections = totalTokens(u.corrections);
  d.usagePrompts = (d.usagePrompts ?? 0) + 1;
  d.tokens = (d.tokens ?? 0) + totalTokens(u.first) + corrections;
  d.correctionTokens = (d.correctionTokens ?? 0) + corrections;
}

export function sharedPrompt(e: StoredEvent, names: string[]): SharedPrompt {
  return {
    id: e.id,
    timestamp: e.timestamp,
    agent: e.agent,
    // The server takes at most 20,000 characters per text; longer ones are shortened rather than failing the sync.
    text: removeNames(e.text, names).slice(0, MAX_TEXT),
    followUps: e.followUps.slice(0, 50).map((t) => removeNames(t, names).slice(0, MAX_TEXT)),
    outcome: e.outcome,
    score: weaknessScore(e),
    findings: e.findings.slice(0, 50).map((f) => ({ ruleId: f.ruleId, severity: f.severity, message: removeNames(f.message, names), evidence: removeNames(f.evidence, names) })),
    // Numbers only. Left out when there is none, so prompts without usage keep the hash they were synced with.
    ...(e.usage ? { usage: { first: tokenNumbers(e.usage.first), corrections: tokenNumbers(e.usage.corrections) } } : {}),
  };
}

/** Only the known number fields, whatever else the stored JSON holds. */
const tokenNumbers = (u: TokenUsage): TokenUsage => ({ input: u.input, output: u.output, cacheWrite: u.cacheWrite, cacheRead: u.cacheRead });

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
export function nextBatch(
  store: Store,
  opts: {
    repo: string;
    developerId: string;
    mode: 'private' | 'share';
    names: string[];
    snapshotAt?: string;
    /** Prompts the server declined earlier in this sync; left out so the sync moves on. */
    skip?: ReadonlySet<string>;
  },
): SyncBatch {
  // Oldest first, so a sync split over several requests sends history in order.
  const events = store
    .listEvents()
    .filter((e) => e.outcome !== 'pending' && hasValidTimestamp(e))
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp) || a.id.localeCompare(b.id));
  const synced = store.syncedHashes();
  const present = new Set(events.map((e) => e.id));
  const syncedGone = [...synced.keys()].filter((id) => opts.mode === 'private' || !present.has(id));
  // Prompts deleted since the last sync started are sent as deletions too, even if this database never recorded
  // sending them: a sync can reach the server and then fail before its answer is recorded. They go after the
  // recorded ones and are not acknowledged, so the next request moves on through `syncedGone`.
  const extra = opts.mode === 'share' ? store.deletedSince(store.getMeta('last_sync_at')).filter((id) => !synced.has(id)) : [];
  const deleted = [...syncedGone, ...extra].slice(0, MAX_DELETED);
  // Only deletions this request carries are acknowledged; the rest go in the next request.
  const removed = syncedGone.slice(0, MAX_DELETED);
  let more = syncedGone.length > MAX_DELETED;
  const prompts: SharedPrompt[] = [];
  const sent: SyncBatch['sent'] = [];
  let bytes = 0;
  if (opts.mode === 'share') {
    for (const e of events) {
      const p = sharedPrompt(e, opts.names);
      const h = hash(p);
      if (synced.get(e.id) === h || opts.skip?.has(e.id)) continue;
      const size = Buffer.byteLength(JSON.stringify(p));
      if (prompts.length === MAX_PROMPTS_PER_REQUEST || (prompts.length && bytes + size > MAX_PROMPT_BYTES)) {
        more = true;
        break;
      }
      bytes += size;
      prompts.push(p);
      sent.push({ id: e.id, hash: h });
    }
  }
  // AGENTS.md lines are only sent in share mode: private mode sends summaries and nothing else. Reasons are left out
  // (the server never shows them, and a review's reason can describe prompts); names are removed from the line.
  const candidates =
    opts.mode === 'share'
      ? [...store.listSuggestions('pending'), ...store.listSuggestions('approved')].slice(0, 100).map((s) => ({ line: removeNames(s.line, opts.names).slice(0, 300), reason: '' }))
      : [];
  return {
    request: {
      repo: opts.repo,
      developerId: opts.developerId,
      mode: opts.mode,
      deleteAll: false,
      days: daySummaries(events),
      prompts,
      deletedPromptIds: deleted,
      candidates,
      ...(opts.snapshotAt ? { snapshotAt: opts.snapshotAt } : {}),
    },
    sent,
    removed,
    more,
  };
}
