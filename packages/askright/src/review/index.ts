import { z } from 'zod';
import type { ProjectProfile } from '../core/index.js';
import { toApiPrompt } from '../dashboard/data.js';
import { weaknessScore } from '../report/score.js';
import type { Store } from '../store/index.js';
import { agentsHasLine, readAgentsLines } from '../suggest/agents-md.js';
import { envValues, redact } from '../redact/index.js';

/** What `/askright:review` must send back to `askright review save`. Kept small so Claude can produce it reliably. */
export const ReviewResult = z.object({
  summary: z.string().trim().min(1).max(2000),
  hints: z
    .array(z.object({ text: z.string().trim().min(1).max(500), promptIds: z.array(z.string()).max(20).default([]) }))
    .min(1)
    .max(10),
  agentsMd: z
    .array(
      z.object({
        // One line: AGENTS.md gets it as a single list item, and a line break could add headings or other text.
        line: z.string().trim().min(1).max(300).regex(/^[^\r\n]*$/, 'must be a single line'),
        reason: z.string().trim().min(1).max(500),
      }),
    )
    .max(10)
    .default([]),
  /** A better way to write one of the exported prompts, shown next to it on the dashboard and in `askright report`. */
  rewrites: z
    .array(z.object({ promptId: z.string().min(1), text: z.string().trim().min(1).max(2000) }))
    .max(10)
    .default([]),
});
export type ReviewResult = z.infer<typeof ReviewResult>;

export interface ReviewExport {
  repo: string;
  profile: ProjectProfile;
  window: { since: string; prompts: number };
  /** Redacted prompts, weakest first. */
  prompts: Array<Pick<ReturnType<typeof toApiPrompt>, 'id' | 'shortId' | 'timestamp' | 'text' | 'followUps' | 'interruptions' | 'outcome' | 'score' | 'findings'>>;
  /** Current AGENTS.md, so suggestions don't repeat it. */
  agentsMd: string[];
  /** The JSON shape `askright review save` accepts. */
  expectedOutput: unknown;
}

const EXPECTED = {
  summary: 'Two or three sentences on how this developer prompts and the single most useful change.',
  hints: [{ text: 'One concrete, actionable tip, written to the developer.', promptIds: ['ids of prompts that show the problem'] }],
  agentsMd: [{ line: 'One instruction for the coding agent, to add to AGENTS.md.', reason: 'Why: which prompts or corrections show the agent needs it.' }],
  rewrites: [{ promptId: 'id of a weak prompt', text: 'The same request, written the way the developer should have asked it.' }],
};

export function exportForReview(store: Store, repo: string, profile: ProjectProfile, since: string, limit: number): ReviewExport {
  const events = store.listEvents({ since });
  // Pending prompts are left out: their id changes once their turn completes, so a hint or rewrite would be lost.
  const prompts = events
    .filter((e) => e.outcome !== 'pending')
    .sort((a, b) => weaknessScore(b) - weaknessScore(a) || b.timestamp.localeCompare(a.timestamp))
    .slice(0, limit)
    .map((e) => {
      const p = toApiPrompt(e);
      return { id: p.id, shortId: p.shortId, timestamp: p.timestamp, text: p.text, followUps: p.followUps, interruptions: p.interruptions ?? 0, outcome: p.outcome, score: p.score, findings: p.findings };
    });
  return { repo, profile, window: { since, prompts: events.length }, prompts, agentsMd: readAgentsLines(repo), expectedOutput: EXPECTED };
}

export interface SaveOutcome {
  reviewId: number;
  hints: number;
  rewrites: number;
  suggestionsAdded: number;
  suggestionsSkipped: number;
}

/** Validate and store a review. Suggestions already in AGENTS.md or suggested before are skipped. */
export function saveReview(store: Store, repo: string, input: unknown, now: Date = new Date()): SaveOutcome {
  const result = ReviewResult.parse(input);
  const known = new Set(store.listEvents().map((e) => e.id));
  const hints = result.hints.map((h) => ({ text: h.text, promptIds: h.promptIds.filter((id) => known.has(id)) }));
  // Rewrites are written from redacted prompts, but are redacted again before storing in case one reintroduces a secret.
  const env = envValues(repo);
  const rewrites = result.rewrites
    .filter((r) => known.has(r.promptId))
    .map((r) => ({ promptId: r.promptId, text: redact(r.text, { envValues: env }).text }));
  const reviewId = store.saveReview(result.summary, hints, now, rewrites);
  let added = 0;
  for (const s of result.agentsMd) {
    if (!agentsHasLine(repo, s.line) && store.addSuggestion({ line: s.line, reason: s.reason, source: 'review' }, now) !== null) added++;
  }
  return { reviewId, hints: hints.length, rewrites: store.rewriteCount(reviewId), suggestionsAdded: added, suggestionsSkipped: result.agentsMd.length - added };
}
