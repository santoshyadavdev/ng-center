import { constants, copyFileSync, existsSync, linkSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import { agentHome, isInitialized, repoDbPath, statePath } from '../config/paths.js';
import { stableId, type PromptEvent } from '../core/index.js';
import {
  draftName,
  draftSkill,
  findInstalledSkills,
  findPublicSkills,
  findSkillCandidates,
  type Fetch,
  type PublicMatch,
  type SkillCandidate,
} from '../skills/index.js';
import { StateStore, Store } from '../store/index.js';
import { openRepoStore, plural, UsageError, type Env, type Write } from './shared.js';

const excerpt = (text: string, max = 100) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

/** Quote a value for a shell command line only when it needs it. */
const shellArg = (s: string) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);

/** A short id for a group, from its oldest prompt, which stays put as new prompts join the group. */
export function groupId(candidate: SkillCandidate): string {
  return stableId(candidate.prompts[candidate.prompts.length - 1]!.id).slice(0, 6);
}

/**
 * How `--write` refers to a group: its draft name when that is unique in the list, else its number, then the
 * group's id, so the command can't write a different group that took the same name or number later.
 */
export function writeKey(candidates: SkillCandidate[], index: number): string {
  const candidate = candidates[index]!;
  const name = draftName(candidate);
  const ref = candidates.filter((c) => draftName(c) === name).length === 1 ? name : String(index + 1);
  return `${ref}:${groupId(candidate)}`;
}

/**
 * The group `--write` names, by draft name or by list number, optionally followed by `:<id>`. When the id no
 * longer matches, the list changed since it was shown, so nothing is guessed.
 */
export function pickCandidate(candidates: SkillCandidate[], key: string): SkillCandidate | string {
  const [ref = '', id] = key.split(':', 2);
  let picked: SkillCandidate | undefined;
  if (/^\d+$/.test(ref)) {
    picked = candidates[Number(ref) - 1];
    if (!picked) return `No repeated prompt numbered "${ref}". The list may have changed.`;
  } else {
    const named = candidates.filter((c) => draftName(c) === ref);
    if (named.length > 1) return `More than one group is named "${ref}"; use its number.`;
    picked = named[0];
    if (!picked) return `No repeated prompt named "${ref}". The list may have changed.`;
  }
  if (id !== undefined && groupId(picked) !== id) return `"${key}" is no longer the group you listed. The list has changed.`;
  return picked;
}

export function renderSkills(
  candidates: SkillCandidate[],
  scope: string,
  /** The flags that select the same prompts again (`--repo`, `--all`), with a leading space. */
  flags: string,
  publicMatches: Map<SkillCandidate, PublicMatch> = new Map(),
): string {
  if (candidates.length === 0) {
    return `No repeated prompts found ${scope}. askright looks for long prompts you wrote in 3 or more sessions.\n`;
  }
  const lines = [`askright skills: ${plural(candidates.length, 'prompt')} you keep writing ${scope}`, ''];
  candidates.forEach((c, i) => {
    const repos = c.repos.length > 1 ? `, ${c.repos.length} repos` : '';
    lines.push(`${i + 1}. ${plural(c.prompts.length, 'prompt')} in ${c.sessions} sessions${repos}: ${c.terms.slice(0, 5).join(', ')}`);
    lines.push(`   e.g. "${excerpt(c.prompts[0]!.text)}"`);
    if (c.covered && c.nearest) {
      lines.push(`   Skill ${c.nearest.skill.name} already covers this. Ask for it by name (/${c.nearest.skill.name}) instead of writing it out.`);
    } else {
      const near = c.nearest ? ` (closest: ${c.nearest.skill.name})` : '';
      const draft = `Draft one: askright skills${flags} --write ${writeKey(candidates, i)}`;
      const found = publicMatches.get(c);
      if (found) {
        lines.push(`   No installed skill covers this${near}.`);
        lines.push(`   Public skill ${found.skill.name} (${found.skill.url}) looks like a match.`);
        lines.push(`   ${draft}`);
      } else {
        lines.push(`   No installed skill covers this${near}. ${draft}`);
      }
    }
    lines.push('');
  });
  return lines.join('\n');
}

function readEvents(repos: string[]): PromptEvent[] {
  const events: PromptEvent[] = [];
  for (const repo of repos) {
    const store = new Store(repoDbPath(repo));
    try {
      events.push(...store.listEvents());
    } finally {
      store.close();
    }
  }
  return events;
}

const OPTIONS = {
  repo: { type: 'string' },
  all: { type: 'boolean', default: false },
  json: { type: 'boolean', default: false },
  write: { type: 'string' },
  personal: { type: 'boolean', default: false },
  online: { type: 'boolean', default: false },
} as const;

type Values = ReturnType<typeof parseArgs<{ args: string[]; options: typeof OPTIONS }>>['values'];

interface Loaded {
  values: Values;
  repo: string;
  /** Flags that select the same prompts again, for the commands askright suggests. */
  flags: string;
  repos: string[];
  home: string;
  candidates: SkillCandidate[];
}

function load(args: string[], write: Write, env: Env, cwd: string): Loaded | null {
  const { values } = parseArgs({ args, options: OPTIONS });
  if (values.personal && values.write === undefined) throw new UsageError('--personal only applies with --write.');
  if (values.json && values.write !== undefined) throw new UsageError('Use either --json or --write, not both.');
  if (values.online && values.write !== undefined) throw new UsageError('--online only applies when listing groups, not with --write.');

  const opened = openRepoStore(values.repo, cwd, write);
  if (!opened) return null;
  const { repo } = opened;
  opened.store.close();

  let repos = [repo];
  if (values.all) {
    const state = new StateStore(statePath(env));
    try {
      repos = [...new Set([repo, ...state.allRepos()])].filter((r) => isInitialized(r));
    } finally {
      state.close();
    }
  }

  const home = agentHome(env);
  const flags = `${values.repo !== undefined ? ` --repo ${shellArg(repo)}` : ''}${values.all ? ' --all' : ''}`;
  return { values, repo, flags, repos, home, candidates: findSkillCandidates(readEvents(repos), findInstalledSkills(home, repo)) };
}

/** True if `path`, or its nearest folder that exists, resolves inside `root` once links are followed. */
function staysInside(root: string, path: string): boolean {
  let existing = path;
  while (!existsSync(existing) && dirname(existing) !== existing) existing = dirname(existing);
  const rel = relative(realpathSync(root), realpathSync(existing));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/** Create `file` with `text` only if it doesn't exist, and never let a half-written file appear under its name. */
export function createExclusive(file: string, text: string): boolean {
  const tmp = join(dirname(file), `.${basename(file)}.${process.pid}.tmp`);
  writeFileSync(tmp, text, { flag: 'wx' });
  try {
    try {
      linkSync(tmp, file);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'EPERM' && code !== 'ENOTSUP' && code !== 'EXDEV') throw err;
      // Filesystems without hard links: still refuse to replace an existing file.
      copyFileSync(tmp, file, constants.COPYFILE_EXCL);
    }
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw err;
  } finally {
    rmSync(tmp, { force: true });
  }
}

function writeDraft({ values, repo, flags, home, candidates }: Loaded, write: Write): number {
  const picked = pickCandidate(candidates, values.write!);
  if (typeof picked === 'string') throw new UsageError(`${picked} Run askright skills${flags} to see the list.`);
  const candidate = picked;
  if (candidate.covered && candidate.nearest) {
    write(`Skill ${candidate.nearest.skill.name} already covers this (${candidate.nearest.skill.path}). Nothing written.\n`);
    return 1;
  }
  const name = draftName(candidate);
  const dir = join(values.personal ? join(home, '.claude', 'skills') : join(repo, '.claude', 'skills'), name);
  const file = join(dir, 'SKILL.md');
  // A linked .claude or skills folder could send a repo draft somewhere else. Your home folder is yours to link.
  if (!values.personal && !staysInside(repo, dir)) {
    write(`${dir} leads outside ${repo} through a symbolic link. Nothing written.\n`);
    return 1;
  }
  mkdirSync(dir, { recursive: true });
  if (!createExclusive(file, draftSkill(candidate, name))) {
    write(`${file} already exists. Nothing written.\n`);
    return 1;
  }
  write(`Wrote ${file}\nIt is a draft: edit the description and steps before you rely on it.\n`);
  return 0;
}

function list({ values, repo, flags, repos, candidates }: Loaded, write: Write, publicMatches: Map<SkillCandidate, PublicMatch>): number {
  if (values.json) {
    const out = candidates.map((c, i) => {
      const found = publicMatches.get(c);
      return {
        write: c.covered ? null : writeKey(candidates, i),
        prompts: c.prompts.map((p) => p.id),
        sessions: c.sessions,
        repos: c.repos,
        terms: c.terms,
        nearest: c.nearest ? { name: c.nearest.skill.name, path: c.nearest.skill.path, score: Number(c.nearest.score.toFixed(3)) } : null,
        covered: c.covered,
        public: found ? { name: found.skill.name, url: found.skill.url, source: found.skill.source, score: Number(found.score.toFixed(3)) } : null,
        draft: c.covered ? null : draftSkill(c),
      };
    });
    write(`${JSON.stringify(out, null, 2)}\n`);
    return 0;
  }
  const scope = values.all ? `across ${plural(repos.length, 'repo')}` : `in ${basename(repo)}`;
  write(renderSkills(candidates, scope, flags, publicMatches));
  return 0;
}

/**
 * `askright skills [--all] [--json] [--write <name|n> [--personal]]`: find long prompts written again and again,
 * point to an installed skill that covers them, or draft a SKILL.md. Never touches the network.
 */
export function cmdSkills(args: string[], write: Write, env: Env, cwd: string): number {
  const loaded = load(args, write, env, cwd);
  if (!loaded) return 1;
  if (loaded.values.online) throw new UsageError('--online is handled by the askright command, not main().');
  return loaded.values.write !== undefined ? writeDraft(loaded, write) : list(loaded, write, new Map());
}

export interface SkillsOnlineDeps {
  fetch?: Fetch;
  /** Where the lines saying what is sent go. Defaults to stderr with --json (to keep stdout valid JSON), else `write`. */
  log?: Write;
}

/**
 * `askright skills --online`: the same list, plus a public skill for groups no installed skill covers.
 * Returns null without --online, so main() handles the command and nothing touches the network.
 */
export function mainSkillsOnline(argv: string[], write: Write, env: Env, cwd: string, deps: SkillsOnlineDeps = {}): Promise<number> | null {
  const [command, ...rest] = argv;
  if (command !== 'skills' || !rest.includes('--online')) return null;
  return (async () => {
    const loaded = load(rest, write, env, cwd);
    if (!loaded) return 1;
    const log = deps.log ?? (loaded.values.json ? (s: string) => void process.stderr.write(s) : write);
    const publicMatches = await findPublicSkills(loaded.candidates, log, deps.fetch ?? fetch);
    if (!loaded.values.json) write('\n');
    return list(loaded, write, publicMatches);
  })();
}
