import { DEFAULT_GROUP_OPTIONS, tokenize, type SkillCandidate } from './group.js';
import { parseSkill, type InstalledSkill } from './installed.js';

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

/** Every skill on the anthropics/skills curated list, read from its SKILL.md. Skills that fail to load are left out. */
export async function fetchAnthropicSkills(fetchImpl: Fetch = fetch): Promise<PublicSkill[]> {
  const list = (await (await get(fetchImpl, ANTHROPIC_LIST_URL, 'application/json')).json()) as { plugins?: { skills?: unknown }[] };
  const paths = new Set<string>();
  for (const plugin of list.plugins ?? []) {
    for (const p of Array.isArray(plugin.skills) ? plugin.skills : []) {
      if (typeof p !== 'string') continue;
      const path = p.replace(/^\.\//, '').replace(/\/+$/, '');
      if (/^[\w.-]+(?:\/[\w.-]+)*$/.test(path) && !path.split('/').includes('..')) paths.add(path);
    }
  }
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
  return skills.filter((s): s is PublicSkill => s !== null);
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
  const body = (await (await get(fetchImpl, url, 'application/json')).json()) as { skills?: unknown };
  const out: PublicSkill[] = [];
  for (const s of Array.isArray(body.skills) ? (body.skills as { id?: unknown; name?: unknown }[]) : []) {
    if (typeof s.id !== 'string' || typeof s.name !== 'string' || !/^\w[\w.-]*\/\w[\w.-]*\/\w[\w.:-]*$/.test(s.id)) continue;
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
  log(`--online: downloading the anthropics/skills list from ${ANTHROPIC_LIST_URL} (sends nothing about your prompts)\n`);
  try {
    curated = await fetchAnthropicSkills(fetchImpl);
  } catch (err) {
    log(`--online: could not read the anthropics/skills list (${(err as Error).message}). Skipping it.\n`);
  }

  let searchable = true;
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
