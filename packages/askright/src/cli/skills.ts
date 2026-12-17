import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import { agentHome, isInitialized, repoDbPath, statePath } from '../config/paths.js';
import type { PromptEvent } from '../core/index.js';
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

export function renderSkills(
  candidates: SkillCandidate[],
  scope: string,
  allFlag: string,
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
      const draft = `Draft one: askright skills${allFlag} --write ${i + 1}`;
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
  repos: string[];
  home: string;
  candidates: SkillCandidate[];
}

function load(args: string[], write: Write, env: Env, cwd: string): Loaded | null {
  const { values } = parseArgs({ args, options: OPTIONS });
  if (values.personal && values.write === undefined) throw new UsageError('--personal only applies with --write <n>.');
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
  return { values, repo, repos, home, candidates: findSkillCandidates(readEvents(repos), findInstalledSkills(home, repo)) };
}

function writeDraft({ values, repo, home, candidates }: Loaded, write: Write): number {
  const n = Number(values.write);
  const candidate = Number.isInteger(n) ? candidates[n - 1] : undefined;
  if (!candidate) throw new UsageError(`No repeated prompt numbered "${values.write}". Run askright skills${values.all ? ' --all' : ''} to see the list.`);
  if (candidate.covered && candidate.nearest) {
    write(`Skill ${candidate.nearest.skill.name} already covers this (${candidate.nearest.skill.path}). Nothing written.\n`);
    return 1;
  }
  const name = draftName(candidate);
  const dir = join(values.personal ? join(home, '.claude', 'skills') : join(repo, '.claude', 'skills'), name);
  const file = join(dir, 'SKILL.md');
  if (existsSync(file)) {
    write(`${file} already exists. Nothing written.\n`);
    return 1;
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, draftSkill(candidate, name));
  write(`Wrote ${file}\nIt is a draft: edit the description and steps before you rely on it.\n`);
  return 0;
}

function list({ values, repo, repos, candidates }: Loaded, write: Write, publicMatches: Map<SkillCandidate, PublicMatch>): number {
  if (values.json) {
    const out = candidates.map((c) => {
      const found = publicMatches.get(c);
      return {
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
  write(renderSkills(candidates, scope, values.all ? ' --all' : '', publicMatches));
  return 0;
}

/**
 * `askright skills [--all] [--json] [--write <n> [--personal]]`: find long prompts written again and again,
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
