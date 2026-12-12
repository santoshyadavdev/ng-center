import { parseArgs } from 'node:util';
import { readLocalSettings, updateLocalSettings } from '../config/local.js';
import { openRepoStore, UsageError, type Write } from './shared.js';

const EXPLAIN = {
  on: 'on: when a prompt you send in Claude Code breaks a rule, askright shows a short hint. It never blocks or changes the prompt.',
  off: 'off: askright stores prompts quietly. See them later with askright report or the dashboard.',
};

/** `askright hints [on|off]`: show or set live hints in Claude Code for this repo. Only affects this developer. */
export function cmdHints(args: string[], write: Write, cwd: string): number {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { repo: { type: 'string' } } });
  const choice = positionals[0];
  if (choice !== undefined && choice !== 'on' && choice !== 'off') throw new UsageError(`Unknown hints setting "${choice}". Use on or off.`);
  const opened = openRepoStore(values.repo, cwd, write);
  if (!opened) return 1;
  opened.store.close();
  const current = readLocalSettings(opened.repo).hints;
  const next = choice === undefined ? current : choice === 'on';
  if (next !== current) updateLocalSettings(opened.repo, { hints: next });
  write(`${choice ? 'Hints are now ' : 'Hints are '}${EXPLAIN[next ? 'on' : 'off']}\n`);
  return 0;
}
