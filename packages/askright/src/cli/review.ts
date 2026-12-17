import { parseArgs } from 'node:util';
import { getDotPath, ValiError } from 'valibot';
import { buildProfile, EMPTY_PROFILE } from '../context/index.js';
import { exportForReview, saveReview } from '../review/index.js';
import { parseSince } from '../util/since.js';
import { openRepoStore, plural, UsageError, type Write } from './shared.js';

/**
 * `askright review export [--since 7d] [--limit 50]` prints redacted prompts as JSON for `/askright:review`.
 * `askright review save` reads Claude's analysis as JSON on stdin and stores hints and AGENTS.md suggestions.
 */
export function cmdReview(args: string[], write: Write, cwd: string, readStdin: () => string, now: Date = new Date()): number {
  const [sub, ...rest] = args;
  const { values } = parseArgs({
    args: rest,
    options: { repo: { type: 'string' }, since: { type: 'string', default: '7d' }, limit: { type: 'string', default: '50' } },
  });
  if (sub !== 'export' && sub !== 'save') throw new UsageError('Use `askright review export` or `askright review save`.');
  const opened = openRepoStore(values.repo, cwd, write);
  if (!opened) return 1;
  const { repo, store } = opened;
  try {
    if (sub === 'export') {
      const limit = Number(values.limit);
      if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new UsageError(`Invalid --limit "${values.limit}".`);
      let since: string;
      try {
        since = parseSince(values.since!, now);
      } catch (err) {
        throw new UsageError((err as Error).message.replace('Invalid since', 'Invalid --since'));
      }
      let profile = EMPTY_PROFILE;
      try {
        profile = buildProfile(repo);
      } catch {
        // Not an Angular project, or unreadable: the review still works on generic findings.
      }
      write(`${JSON.stringify(exportForReview(store, repo, profile, since, limit), null, 2)}\n`);
      return 0;
    }

    let input: unknown;
    try {
      input = JSON.parse(readStdin());
    } catch {
      write('askright review save: stdin is not valid JSON.\n');
      return 2;
    }
    try {
      const r = saveReview(store, repo, input, now);
      write(
        `Saved review with ${plural(r.hints, 'hint')} and ${plural(r.rewrites, 'rewrite')}. ${plural(r.suggestionsAdded, 'AGENTS.md suggestion')} added` +
          (r.suggestionsSkipped ? ` (${r.suggestionsSkipped} already known)` : '') +
          `. ${store.listSuggestions('pending').length} waiting for approval in all` +
          '.\nSee them with `askright digest`, approve suggestions with `askright suggest`, or open `askright dashboard`.\n',
      );
      return 0;
    } catch (err) {
      if (err instanceof ValiError) {
        write(`askright review save: the JSON doesn't match the expected shape:\n${err.issues.map((i) => `  ${getDotPath(i) || '(root)'}: ${i.message}`).join('\n')}\n`);
        return 2;
      }
      throw err;
    }
  } finally {
    store.close();
  }
}
