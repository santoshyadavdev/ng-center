import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import { agentHome, isInitialized, repoDbPath, statePath } from '../config/paths.js';
import type { PromptEvent } from '../core/index.js';
import { draftName, draftSkill, findInstalledSkills, findSkillCandidates, type SkillCandidate } from '../skills/index.js';
import { StateStore, Store } from '../store/index.js';
import { openRepoStore, plural, UsageError, type Env, type Write } from './shared.js';

const excerpt = (text: string, max = 100) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

export function renderSkills(candidates: SkillCandidate[], scope: string, allFlag: string): string {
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
      lines.push(`   No installed skill covers this${near}. Draft one: askright skills${allFlag} --write ${i + 1}`);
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

/**
 * `askright skills [--all] [--json] [--write <n> [--personal]]`: find long prompts written again and again,
 * point to an installed skill that covers them, or draft a SKILL.md.
 */
export function cmdSkills(args: string[], write: Write, env: Env, cwd: string): number {
  const { values } = parseArgs({
    args,
    options: {
      repo: { type: 'string' },
      all: { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
      write: { type: 'string' },
      personal: { type: 'boolean', default: false },
    },
  });
  if (values.personal && values.write === undefined) throw new UsageError('--personal only applies with --write <n>.');
  if (values.json && values.write !== undefined) throw new UsageError('Use either --json or --write, not both.');

  const opened = openRepoStore(values.repo, cwd, write);
  if (!opened) return 1;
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
  const candidates = findSkillCandidates(readEvents(repos), findInstalledSkills(home, repo));

  if (values.write !== undefined) {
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

  if (values.json) {
    const out = candidates.map((c) => ({
      prompts: c.prompts.map((p) => p.id),
      sessions: c.sessions,
      repos: c.repos,
      terms: c.terms,
      nearest: c.nearest ? { name: c.nearest.skill.name, path: c.nearest.skill.path, score: Number(c.nearest.score.toFixed(3)) } : null,
      covered: c.covered,
      draft: c.covered ? null : draftSkill(c),
    }));
    write(`${JSON.stringify(out, null, 2)}\n`);
    return 0;
  }

  const scope = values.all ? `across ${plural(repos.length, 'repo')}` : `in ${basename(repo)}`;
  write(renderSkills(candidates, scope, values.all ? ' --all' : ''));
  return 0;
}
