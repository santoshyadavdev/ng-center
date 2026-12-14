import { addUsage, emptyUsage, stableId, type Outcome, type PromptEvent, type PromptUsage, type RawTurn } from '../core/index.js';

const CORRECTION =
  /^\s*(no\b|nope\b|don['’]?t\b|do not\b|instead\b|actually\b|wrong\b|still\b|stop\b|that['’]?s (not|wrong)|it (didn['’]?t|doesn['’]?t|still)|not (what|like)|why did you)|\buse .+ instead\b|\bthat (broke|failed)\b/i;

/** Openings that look like a correction but aren't: politeness ("no worries") or adding to the request ("actually, also"). */
const NOT_CORRECTION =
  /^\s*(no (worries|problem|prob|rush|thanks)\b|actually,?\s+(also|and|one more|(can|could) you also|let['’]?s also|please also)\b)/i;
/** Corrections that can appear anywhere in the message. */
const CORRECTION_ANYWHERE = /\buse .+ instead\b|\bthat (broke|failed)\b/i;

export function isCorrection(text: string): boolean {
  return NOT_CORRECTION.test(text) ? CORRECTION_ANYWHERE.test(text) : CORRECTION.test(text);
}

interface Draft {
  first: RawTurn;
  followUps: string[];
  replied: boolean;
  interruptions: number;
  usage: PromptUsage | null;
}

/** Whether two working directories belong to the same repo. Default: the same directory. */
export type SameRepo = (a: string | null, b: string | null) => boolean;

/**
 * Group a session's turns into prompts. A correction only joins the earlier prompt when both were made in the same
 * repo: a follow-up from another repo would otherwise be stored, redacted and shared under the first repo.
 */
export function buildEvents(turns: RawTurn[], sameRepo: SameRepo = (a, b) => a === b): PromptEvent[] {
  const sessions = new Map<string, RawTurn[]>();
  for (const t of turns) {
    const key = `${t.agent}\u0000${t.sessionId}`;
    const list = sessions.get(key) ?? [];
    list.push(t);
    sessions.set(key, list);
  }

  const events: PromptEvent[] = [];
  for (const list of sessions.values()) {
    list.sort((a, b) => a.index - b.index);
    let current: Draft | null = null;
    let repliedSinceUser = false;
    const drafts: Draft[] = [];

    for (const t of list) {
      if (t.signal === 'usage') {
        // Tokens count on the prompt being answered: its first answer until a correction or interruption, then
        // corrections. Usage before any prompt (a resumed session) belongs to no prompt.
        if (current && t.usage) {
          const u = (current.usage ??= { first: emptyUsage(), corrections: emptyUsage() });
          if (current.followUps.length || current.interruptions) u.corrections = addUsage(u.corrections, t.usage);
          else u.first = addUsage(u.first, t.usage);
        }
        continue;
      }
      if (t.signal === 'interrupt') {
        if (current) current.interruptions++;
        // The agent was working on it, so a correction typed right after counts as a follow-up.
        repliedSinceUser = true;
        continue;
      }
      if (t.role === 'assistant') {
        if (current) current.replied = true;
        repliedSinceUser = true;
        continue;
      }
      if (current && repliedSinceUser && isCorrection(t.text) && sameRepo(current.first.cwd, t.cwd)) {
        current.followUps.push(t.text);
      } else {
        current = { first: t, followUps: [], replied: false, interruptions: 0, usage: null };
        drafts.push(current);
      }
      repliedSinceUser = false;
    }

    for (const d of drafts) {
      const outcome: Outcome = d.followUps.length > 0 || d.interruptions > 0 ? 'retried' : d.replied ? 'accepted' : 'abandoned';
      events.push({
        id: stableId(d.first.agent, d.first.sessionId, d.first.key ?? d.first.index),
        agent: d.first.agent,
        sessionId: d.first.sessionId,
        timestamp: d.first.timestamp,
        repo: d.first.cwd,
        text: d.first.text,
        followUps: d.followUps,
        outcome,
        ...(d.interruptions > 0 ? { interruptions: d.interruptions } : {}),
        ...(d.usage ? { usage: d.usage } : {}),
      });
    }
  }
  return events;
}
