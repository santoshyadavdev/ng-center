import { DEFAULT_GROUP_OPTIONS, tokenize, type SkillCandidate } from './group.js';
import { parseSkill, type InstalledSkill } from './installed.js';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export type Fetch = typeof fetch;

/** A skill published on the internet. `path` holds the same URL as `url`, so it fits where installed skills go. */
export interface PublicSkill extends InstalledSkill {
  url: string;
  source: 'anthropics/skills' | 'skills.sh';
}

export interface PublicMatch {
  skill: PublicSkill;
  score: number;
}

/** The curated list in Anthropic's skills repo. Downloading it sends nothing about the developer's prompts. */
export const ANTHROPIC_LIST_URL = 'https://raw.githubusercontent.com/anthropics/skills/main/.claude-plugin/marketplace.json';
const ANTHROPIC_RAW = 'https://raw.githubusercontent.com/anthropics/skills/main/';
const ANTHROPIC_TREE = 'https://github.com/anthropics/skills/tree/main/';
const SKILLS_SH_SEARCH = 'https://skills.sh/api/search';

/** How many of a group's top terms go into a search. Fewer words, less said about the prompts. */
export const QUERY_TERMS = 4;

const TIMEOUT_MS = 10_000;

/** Text from a public list is printed to a terminal: drop control characters and cap the length. */
const clean = (s: string, max = 80) => s.replace(/\p{C}+/gu, ' ').trim().slice(0, max);

async function get(fetchImpl: Fetch, url: string, accept: string): Promise<Response> {
  const res = await fetchImpl(url, { headers: { accept }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return res;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The curated list, plus how many listed skills could not be read. */
export interface AnthropicSkills {
  skills: PublicSkill[];
  missing: number;
}

/** Every skill on the anthropics/skills curated list that could be read. */
export async function fetchAnthropicSkills(fetchImpl: Fetch = fetch): Promise<PublicSkill[]> {
  return (await loadAnthropicSkills(fetchImpl)).skills;
}

/** The anthropics/skills curated list, read from each SKILL.md. Throws if the list itself can't be read. */
export async function loadAnthropicSkills(fetchImpl: Fetch = fetch): Promise<AnthropicSkills> {
  const list: unknown = await (await get(fetchImpl, ANTHROPIC_LIST_URL, 'application/json')).json();
  const paths = new Set<string>();
  for (const plugin of isRecord(list) && Array.isArray(list.plugins) ? list.plugins : []) {
    if (!isRecord(plugin) || !Array.isArray(plugin.skills)) continue;
    for (const p of plugin.skills) {
      if (typeof p !== 'string') continue;
      const path = p.replace(/^\.\//, '').replace(/\/+$/, '');
      if (/^[\w.-]+(?:\/[\w.-]+)*$/.test(path) && !path.split('/').includes('..')) paths.add(path);
    }
  }
  // A list with no skills in it (an empty or reshaped response) can't keep anything local, so treat it as unreadable.
  if (paths.size === 0) throw new Error('the list names no skills');
  const skills = await Promise.all(
    [...paths].map(async (path): Promise<PublicSkill | null> => {
      try {
        const text = await (await get(fetchImpl, `${ANTHROPIC_RAW}${path}/SKILL.md`, 'text/plain')).text();
        const parsed = parseSkill(`${path}/SKILL.md`, text);
        const url = `${ANTHROPIC_TREE}${path}`;
        return { name: clean(parsed.name), description: clean(parsed.description, 1000), path: url, url, source: 'anthropics/skills' };
      } catch {
        return null;
      }
    }),
  );
  const found = skills.filter((s): s is PublicSkill => s !== null);
  return { skills: found, missing: skills.length - found.length };
}

/** The only text a skills.sh search sends: the group's top terms, never prompt text. */
export function searchTerms(candidate: SkillCandidate, n = QUERY_TERMS): string {
  return candidate.terms.slice(0, n).join(' ');
}

export function skillsShSearchUrl(terms: string): string {
  return `${SKILLS_SH_SEARCH}?${new URLSearchParams({ q: terms, limit: '10' })}`;
}

/** Skills skills.sh returns for a search. It gives names, not descriptions, so matches rest on the name alone. */
export async function searchSkillsSh(url: string, fetchImpl: Fetch = fetch): Promise<PublicSkill[]> {
  const body: unknown = await (await get(fetchImpl, url, 'application/json')).json();
  const out: PublicSkill[] = [];
  for (const s of isRecord(body) && Array.isArray(body.skills) ? body.skills : []) {
    if (!isRecord(s) || typeof s.id !== 'string' || typeof s.name !== 'string' || !/^\w[\w.-]*\/\w[\w.-]*\/\w[\w.:-]*$/.test(s.id)) continue;
    const page = `https://skills.sh/${s.id}`;
    out.push({ name: clean(s.name), description: '', path: page, url: page, source: 'skills.sh' });
  }
  return out;
}

/**
 * skills.sh gives only a name, and its fuzzy search returns something for most queries. A name counts
 * only if it shares two of the group's top words (or its only word is one of them).
 */
export function nameFits(candidate: SkillCandidate, name: string): boolean {
  const words = [...new Set(tokenize(name.replace(/[-_:.]/g, ' ')))];
  const shared = words.filter((w) => candidate.terms.includes(w)).length;
  return shared >= Math.min(2, words.length) && shared > 0;
}

/**
 * For each group no installed skill covers, the public skill that looks like a match, if any.
 * The curated anthropics/skills list is downloaded once and matched locally. Only groups it doesn't match
 * are searched on skills.sh, and each search URL is written out before it is sent.
 */
export async function findPublicSkills(
  candidates: SkillCandidate[],
  log: (s: string) => void,
  fetchImpl: Fetch = fetch,
  threshold = DEFAULT_GROUP_OPTIONS.skillSimilarity,
): Promise<Map<SkillCandidate, PublicMatch>> {
  const found = new Map<SkillCandidate, PublicMatch>();
  const open = candidates.filter((c) => !c.covered);
  if (open.length === 0) {
    log('--online: installed skills cover every group, so nothing was looked up.\n');
    return found;
  }

  let curated: PublicSkill[] = [];
  // skills.sh is only asked about groups the whole curated list doesn't cover. If that list is missing or
  // incomplete, a search could send terms the curated list would have kept local, so nothing is searched.
  let searchable = true;
  log(`--online: downloading the anthropics/skills list from ${ANTHROPIC_LIST_URL} (sends nothing about your prompts)\n`);
  try {
    const loaded = await loadAnthropicSkills(fetchImpl);
    curated = loaded.skills;
    if (loaded.missing > 0) {
      searchable = false;
      log(`--online: could not read ${plural(loaded.missing, 'anthropics/skills skill')}, so skills.sh is not searched this run.\n`);
    }
  } catch (err) {
    searchable = false;
    log(`--online: could not read the anthropics/skills list (${(err as Error).message}), so skills.sh is not searched this run.\n`);
  }

  for (const c of open) {
    const local = c.match(curated);
    if (local && local.score >= threshold) {
      found.set(c, { skill: local.skill as PublicSkill, score: local.score });
      continue;
    }
    const terms = searchTerms(c);
    if (!searchable || !terms) continue;
    const url = skillsShSearchUrl(terms);
    log(`--online: sending "${terms}" to ${url}\n`);
    try {
      // Names are too short for the description threshold: the shared-words check is the gate, TF-IDF only ranks.
      const remote = c.match((await searchSkillsSh(url, fetchImpl)).filter((s) => nameFits(c, s.name)));
      if (remote) found.set(c, { skill: remote.skill as PublicSkill, score: remote.score });
    } catch (err) {
      log(`--online: skills.sh search failed (${(err as Error).message}). No more searches this run.\n`);
      searchable = false;
    }
  }
  return found;
}
