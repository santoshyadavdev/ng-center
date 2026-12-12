import { readSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { buildProfile, EMPTY_PROFILE } from '../context/index.js';
import { AGENTS_FILE } from '../suggest/agents-md.js';
import { approve } from '../suggest/approve.js';
import { refreshRuleSuggestions } from '../suggest/rules.js';
import { openRepoStore, plural, UsageError, type Write } from './shared.js';

const PAUSE = new Int32Array(new SharedArrayBuffer(4));

/** Read one line from stdin synchronously (the terminal), or null at end of input. */
export function readLineSync(): string | null {
  const buf = Buffer.alloc(1);
  let line = '';
  for (;;) {
    let n = 0;
    try {
      n = readSync(0, buf, 0, 1, null);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EAGAIN') {
        // stdin is non-blocking (shared with another process): wait a little for input instead of spinning.
        Atomics.wait(PAUSE, 0, 0, 50);
        continue;
      }
      return line || null;
    }
    if (n === 0) return line || null;
    const ch = buf.toString('utf8');
    if (ch === '\n') return line.replace(/\r$/, '');
    line += ch;
  }
}

function profileOf(repo: string) {
  try {
    return buildProfile(repo);
  } catch {
    return EMPTY_PROFILE;
  }
}

/**
 * `askright suggest`: go through pending AGENTS.md suggestions and approve (y) or reject (n) each one;
 * approved lines are written to AGENTS.md. `askright suggest list|approve <id>|reject <id>` for scripts.
 */
export function cmdSuggest(
  args: string[],
  write: Write,
  cwd: string,
  // Interactive only in a terminal; when piped (scripts, CI, tests) `askright suggest` lists instead of waiting for input.
  readLine: (() => string | null) | null = process.stdin.isTTY ? readLineSync : null,
): number {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { repo: { type: 'string' } } });
  const [sub = readLine ? 'review' : 'list', ...ids] = positionals;
  if (!['review', 'list', 'approve', 'reject'].includes(sub)) throw new UsageError(`Unknown suggest command "${sub}".`);
  const opened = openRepoStore(values.repo, cwd, write);
  if (!opened) return 1;
  const { repo, store } = opened;
  try {
    refreshRuleSuggestions(store, repo, profileOf(repo));
    const pending = store.listSuggestions('pending');

    if (sub === 'list') {
      if (!pending.length) write('No AGENTS.md suggestions waiting.\n');
      for (const s of pending) write(`#${s.id}  ${s.line}\n     ${s.reason}\n`);
      return 0;
    }
    if (sub === 'approve' || sub === 'reject') {
      if (!ids.length) throw new UsageError(`Give the number of the suggestion to ${sub} (see \`askright suggest list\`).`);
      for (const raw of ids) {
        const id = Number(raw.replace(/^#/, ''));
        if (!Number.isInteger(id)) throw new UsageError(`Invalid suggestion number "${raw}".`);
        if (sub === 'reject') {
          write(store.decideSuggestion(id, 'rejected') ? `Rejected #${id}.\n` : `#${id} is not waiting for a decision.\n`);
          continue;
        }
        const r = approve(store, repo, id);
        write(r === 'not-pending' ? `#${id} is not waiting for a decision.\n` : r === 'approved' ? `Added #${id} to ${AGENTS_FILE}.\n` : `#${id} was already in ${AGENTS_FILE}.\n`);
      }
      return 0;
    }

    if (!pending.length) {
      write('No AGENTS.md suggestions waiting. Run /askright:review in Claude Code to get some.\n');
      return 0;
    }
    write(`${plural(pending.length, 'suggestion')} for ${AGENTS_FILE}. Answer y to add, n to reject, Enter to skip, q to stop.\n\n`);
    let added = 0;
    for (const s of pending) {
      write(`${s.line}\n  why: ${s.reason}\nAdd to ${AGENTS_FILE}? [y/n/Enter/q] `);
      const answer = readLine?.()?.trim().toLowerCase() ?? 'q';
      if (answer === 'q') break;
      if (answer === 'y' || answer === 'yes') {
        if (approve(store, repo, s.id) === 'approved') added++;
      } else if (answer === 'n' || answer === 'no') {
        store.decideSuggestion(s.id, 'rejected');
      }
      write('\n');
    }
    write(`${plural(added, 'line')} added to ${AGENTS_FILE}.${added ? ' Review and commit it.' : ''}\n`);
    return 0;
  } finally {
    store.close();
  }
}
