import { parseArgs } from 'node:util';
import type { Digest } from '../dashboard/api.js';
import { digest, type DigestExtras } from '../dashboard/data.js';
import type { Store } from '../store/index.js';
import { parseSince, previousFrom } from '../util/since.js';
import { openRepoStore, plural, UsageError, type Write } from './shared.js';

const TREND: Record<Digest['trend'], string> = {
  better: 'better than the period before (lower score)',
  worse: 'worse than the period before (higher score)',
  same: 'the same as the period before',
  'no-data': 'not comparable yet (no prompts in one of the two periods)',
};

export function renderDigest(d: Digest, label: string): string {
  const lines = [`askright digest: ${label}`, ''];
  if (d.prompts === 0) {
    lines.push(`No prompts ${label.startsWith('last') ? 'in the ' : ''}${label}.`);
  } else {
    lines.push(`${plural(d.prompts, 'prompt')}, average score ${d.averageScore} (previous period: ${d.previous.averageScore}).`);
    lines.push(`Trend: ${TREND[d.trend]}.`);
  }
  if (d.topMistakes.length) {
    lines.push('', 'Most frequent issues:');
    for (const m of d.topMistakes) lines.push(`  ${String(m.count).padStart(3)}× ${m.ruleId}${m.guidance ? `: ${m.guidance}` : ''}`);
  }
  lines.push('', 'Hints from /askright:review:');
  if (d.hints.length) for (const h of d.hints) lines.push(`  - ${h.text}`);
  else lines.push('  none yet. Run /askright:review in Claude Code to get some.');
  if (d.pendingSuggestions) lines.push('', `${plural(d.pendingSuggestions, 'AGENTS.md suggestion')} waiting: run askright suggest.`);
  return `${lines.join('\n')}\n`;
}

/** `askright digest [--since 24h] [--json]` */
export function cmdDigest(args: string[], write: Write, cwd: string, extras?: (store: Store) => DigestExtras, now: Date = new Date()): number {
  const { values } = parseArgs({ args, options: { repo: { type: 'string' }, since: { type: 'string', default: '24h' }, json: { type: 'boolean', default: false } } });
  let from: Date;
  let prevFrom: string;
  try {
    from = new Date(parseSince(values.since!, now));
    prevFrom = previousFrom(from, now);
  } catch (err) {
    throw new UsageError((err as Error).message.replace('Invalid since', 'Invalid --since'));
  }
  const opened = openRepoStore(values.repo, cwd, write);
  if (!opened) return 1;
  const { store } = opened;
  try {
    const d = digest(store.listEvents({ since: prevFrom }), from, now, extras?.(store));
    write(values.json ? `${JSON.stringify(d, null, 2)}\n` : renderDigest(d, /^\d+[hd]$/.test(values.since!) ? `last ${values.since}` : `since ${values.since}`));
    return 0;
  } finally {
    store.close();
  }
}
