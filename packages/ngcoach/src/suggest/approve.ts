import type { Store } from '../store/index.js';
import { appendAgentsLine } from './agents-md.js';

/** Approve a pending suggestion: append its line to AGENTS.md and mark it approved. */
export function approve(store: Store, repo: string, id: number, now: Date = new Date()): 'approved' | 'already-in-file' | 'not-pending' {
  const s = store.getSuggestion(id);
  if (!s || s.status !== 'pending') return 'not-pending';
  const written = appendAgentsLine(repo, s.line);
  store.decideSuggestion(id, 'approved', now);
  return written ? 'approved' : 'already-in-file';
}
