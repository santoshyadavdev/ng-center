import { parseArgs } from 'node:util';
import { openRepoStore, plural, UsageError, type Write } from './shared.js';

const MIN_PREFIX = 6;

export function cmdDelete(args: string[], write: Write, cwd: string): number {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { repo: { type: 'string' }, all: { type: 'boolean', default: false }, yes: { type: 'boolean', default: false } },
  });
  if (values.all && positionals.length) throw new UsageError('Use either --all or prompt ids, not both.');
  if (!values.all && !positionals.length) throw new UsageError('Give the id of a prompt to delete (see `askright report`), or --all.');

  const opened = openRepoStore(values.repo, cwd, write);
  if (!opened) return 1;
  const { repo, store } = opened;
  try {
    if (values.all) {
      const n = store.countEvents();
      if (!values.yes) {
        write(`This would permanently delete ${plural(n, 'prompt')} from ${repo}. Re-run with --yes to confirm.\n`);
        return 0;
      }
      write(`Deleted ${plural(store.deleteAll(), 'prompt')}. They will not be imported again.\n`);
      return 0;
    }

    const problems: string[] = [];
    const ids: string[] = [];
    for (const prefix of positionals) {
      if (prefix.length < MIN_PREFIX) {
        problems.push(`"${prefix}" is too short: give at least ${MIN_PREFIX} characters of the id.`);
        continue;
      }
      const matches = store.resolveId(prefix);
      if (matches.length === 0) problems.push(`No prompt has an id starting with "${prefix}".`);
      else if (matches.length > 1) problems.push(`"${prefix}" matches ${matches.length} prompts; give more characters.`);
      else ids.push(matches[0]!);
    }
    if (problems.length) {
      write(`${problems.join('\n')}\nNothing was deleted.\n`);
      return 2;
    }
    write(`Deleted ${plural(store.deleteEvents([...new Set(ids)]), 'prompt')}. They will not be imported again.\n`);
    return 0;
  } finally {
    store.close();
  }
}
