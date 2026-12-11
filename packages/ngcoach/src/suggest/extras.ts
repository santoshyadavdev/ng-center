import type { DigestExtras } from '../dashboard/data.js';
import type { Store } from '../store/index.js';

/** Digest content from milestone 4: the latest review's hints and the number of pending AGENTS.md suggestions. */
export function digestExtras(store: Store): DigestExtras {
  return {
    hints: store.latestHints(5).map(({ text, createdAt }) => ({ text, createdAt })),
    pendingSuggestions: store.listSuggestions('pending').length,
  };
}
