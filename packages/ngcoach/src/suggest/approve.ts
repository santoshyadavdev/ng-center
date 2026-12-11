import type { Store } from '../store/index.js';
import { appendAgentsLine } from './agents-md.js';

/**
 * Approve a pending suggestion: append its line to AGENTS.md and mark it approved. Runs under the database write
 * lock, so a decision from another process (CLI or dashboard) cannot land between the check and the update.
 */
export function approve(store: Store, repo: string, id: number, now: Date = new Date()): 'approved' | 'already-in-file' | 'not-pending' {
  return store.exclusive(() => {
    const s = store.getSuggestion(id);
    if (!s || s.status !== 'pending') return 'not-pending';
    const written = appendAgentsLine(repo, s.line);
    store.decideSuggestion(id, 'approved', now);
    return written ? 'approved' : 'already-in-file';
  });
}
