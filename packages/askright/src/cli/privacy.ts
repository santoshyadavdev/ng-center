import { parseArgs } from 'node:util';
import { readLocalSettings, updateLocalSettings } from '../config/local.js';
import { openRepoStore, UsageError, type Write } from './shared.js';

const EXPLAIN = {
  private: 'private: if this repo uses a team server, only summaries (scores, counts, recurring mistakes) leave your machine.',
  share: 'share: if this repo uses a team server, summaries, your redacted prompt text and your AGENTS.md suggestion lines, with names removed, are sent.',
};

/** `askright privacy [private|share]`: show or set what this developer sends to a team server for this repo. */
export function cmdPrivacy(args: string[], write: Write, cwd: string): number {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { repo: { type: 'string' } } });
  const mode = positionals[0];
  if (mode !== undefined && mode !== 'private' && mode !== 'share') throw new UsageError(`Unknown privacy mode "${mode}". Use private or share.`);
  const opened = openRepoStore(values.repo, cwd, write);
  if (!opened) return 1;
  const settings = readLocalSettings(opened.repo);
  try {
    if (mode && mode !== settings.mode) {
      // Marked before (if that fails, nothing changed and running this again works) and after the switch (a sync
      // reads the change revision before the mode, so a sync running now can't acknowledge the switch unseen).
      opened.store.markChanged();
      updateLocalSettings(opened.repo, { mode });
      opened.store.markChanged();
    }
  } finally {
    opened.store.close();
  }
  write(`${mode ? 'Now ' : ''}${EXPLAIN[mode ?? settings.mode]}\n`);
  return 0;
}
