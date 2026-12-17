import type { PromptEvent } from '../core/index.js';
import type { InstalledSkill } from './installed.js';

export interface GroupOptions {
  /** Prompts shorter than this are one-off requests, not a reusable procedure. */
  minWords: number;
  /** Cosine similarity at which two prompts join the same group. */
  similarity: number;
  /** A group must span at least this many separate sessions. */
  minSessions: number;
  /** An installed skill covers a group at or above this similarity. */
  skillSimilarity: number;
  /** Only the most recent prompts are compared (pairwise cost grows with the square). */
  maxPrompts: number;
}

export const DEFAULT_GROUP_OPTIONS: GroupOptions = {
  minWords: 20,
  similarity: 0.35,
  minSessions: 3,
  skillSimilarity: 0.25,
  maxPrompts: 3000,
};

export interface SkillMatch {
  skill: InstalledSkill;
  score: number;
}

export interface SkillCandidate {
  /** Prompts in the group, most recent first. */
  prompts: PromptEvent[];
  sessions: number;
  repos: string[];
  /** Words that best describe the group, most distinctive first. */
  terms: string[];
  /** The installed skill closest to the group, if any. */
  nearest: SkillMatch | null;
  /** True when `nearest` is close enough to use instead of writing a new skill. */
  covered: boolean;
  /** Score other skills (a public list, say) against this group with the same matcher. The best match, or null. */
  match(skills: InstalledSkill[]): SkillMatch | null;
}

/**
 * Turns other tools write into the conversation: scheduled tasks, slash-command expansions, shell echoes,
 * notifications and bot messages. They repeat, but the developer did not write them.
 */
const MACHINE =
  /^\s*(?:<(?:scheduled-task|[a-z-]+-command|bash-(?:input|stdout|stderr)|artifact-view-context|task-notification|side-sessions-event|ci-monitor-event)\b|\[(?:Orca|Your SOUL\.md)\b)/;

/** Pasted build or test output: a recurring error, not a procedure. */
const ERROR_LOG = /✘|\[ERROR\]|\bTest Files\b|\b\d+ failed\b|^\s*at\s|\w+Error:/m;

const STOP = new Set(
  (
    "a an the and or but if then else of to in on at for with by from as is are was were be been being it its it's this that " +
    "these those i you we they he she me my our your us them can could should would will shall may might must just also not no " +
    "do does did done so very please make sure use using used want need like get got let lets let's any all some there here what " +
    "when where which who whom how why into about than too up out over under now new one two only same such more most other " +
    "dont don't im i'm ive i've youre you're thats that's ok okay yes yeah thanks thank"
  ).split(/\s+/),
);

/**
 * Paths, URLs and file names name the files of one task, not the task: drop them before comparing.
 * This also keeps them out of the few words `--online` sends. Anything with a slash counts, so relative
 * paths (`src/app/cart.ts`) go too, and so does a bare file name with an extension (`cart.ts`).
 */
const PATH_OR_URL = /@?["'`]?(?:[^\s"'`]*[\\/][^\s"'`]*|[\w-]+(?:\.[\w-]+)*\.[a-z][a-z0-9]{0,5})["'`]?(?=[\s"'`,;:)!?]|\.?$|\.\s)/gim;

export function tokenize(text: string): string[] {
  return (text.replace(PATH_OR_URL, ' ').toLowerCase().match(/[a-z][a-z0-9_-]{2,}/g) ?? []).filter((w) => !STOP.has(w));
}

type Vector = Map<string, number>;

class Corpus {
  private readonly df = new Map<string, number>();
  constructor(private readonly docs: string[][]) {
    for (const d of docs) for (const w of new Set(d)) this.df.set(w, (this.df.get(w) ?? 0) + 1);
  }
  idf(word: string): number {
    return Math.log((this.docs.length + 1) / ((this.df.get(word) ?? 0) + 1)) + 1;
  }
  /** Unit-length TF-IDF vector, with sublinear term frequency. */
  vector(tokens: string[]): Vector {
    const tf = new Map<string, number>();
    for (const w of tokens) tf.set(w, (tf.get(w) ?? 0) + 1);
    const v: Vector = new Map();
    let norm = 0;
    for (const [w, n] of tf) {
      const x = (1 + Math.log(n)) * this.idf(w);
      v.set(w, x);
      norm += x * x;
    }
    norm = Math.sqrt(norm) || 1;
    for (const [w, x] of v) v.set(w, x / norm);
    return v;
  }
}

export function cosine(a: Vector, b: Vector): number {
  const [small, large] = a.size < b.size ? [a, b] : [b, a];
  let sum = 0;
  for (const [w, x] of small) sum += x * (large.get(w) ?? 0);
  return sum;
}

function centroid(vectors: Vector[]): Vector {
  const c: Vector = new Map();
  for (const v of vectors) for (const [w, x] of v) c.set(w, (c.get(w) ?? 0) + x / vectors.length);
  return c;
}

const sessionKey = (e: PromptEvent) => `${e.agent}\u0000${e.sessionId}`;
const wordCount = (text: string) => text.trim().split(/\s+/).length;

/** Long prompts written in several sessions, grouped by wording, each matched against the installed skills. */
export function findSkillCandidates(
  events: PromptEvent[],
  skills: InstalledSkill[],
  options: Partial<GroupOptions> = {},
): SkillCandidate[] {
  const opts = { ...DEFAULT_GROUP_OPTIONS, ...options };

  // One copy per session and text: sending the same prompt again in a session is a retry, not a habit.
  const seen = new Set<string>();
  const prompts: PromptEvent[] = [];
  const recent = [...events].sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  for (const e of recent) {
    if (prompts.length >= opts.maxPrompts) break;
    if (MACHINE.test(e.text) || wordCount(e.text) < opts.minWords) continue;
    const key = `${sessionKey(e)}\u0000${e.text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    prompts.push(e);
  }

  const tokens = prompts.map((e) => tokenize(e.text));
  const corpus = new Corpus(tokens);
  const vectors = tokens.map((t) => corpus.vector(t));

  // Single-link grouping: two prompts above the threshold end up in the same group.
  const parent = prompts.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!;
    return i;
  };
  for (let i = 0; i < prompts.length; i++) {
    for (let j = i + 1; j < prompts.length; j++) {
      if (cosine(vectors[i]!, vectors[j]!) >= opts.similarity) parent[find(i)] = find(j);
    }
  }
  const groups = new Map<number, number[]>();
  prompts.forEach((_, i) => {
    const root = find(i);
    groups.set(root, [...(groups.get(root) ?? []), i]);
  });

  const skillVector = (s: InstalledSkill) => corpus.vector(tokenize(`${s.name.replace(/[-_:]/g, ' ')} ${s.description}`));
  const nearestTo = (c: Vector, list: { skill: InstalledSkill; v: Vector }[]): SkillMatch | null => {
    let nearest: SkillMatch | null = null;
    for (const { skill, v } of list) {
      const score = cosine(v, c);
      if (score > 0 && (!nearest || score > nearest.score)) nearest = { skill, score };
    }
    return nearest;
  };
  const skillVectors = skills.map((s) => ({ skill: s, v: skillVector(s) }));

  const candidates: SkillCandidate[] = [];
  for (const members of groups.values()) {
    const group = members.map((i) => prompts[i]!);
    const sessions = new Set(group.map(sessionKey)).size;
    if (sessions < opts.minSessions) continue;
    // The same text over and over is a bot or a scheduled task: it is already automated.
    const distinct = new Set(group.map((e) => e.text.trim())).size;
    if (distinct / group.length < 0.5) continue;
    if (group.filter((e) => ERROR_LOG.test(e.text)).length / group.length > 0.5) continue;

    const c = centroid(members.map((i) => vectors[i]!));
    const terms = [...c].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 8).map(([w]) => w);
    const nearest = nearestTo(c, skillVectors);
    candidates.push({
      prompts: group,
      sessions,
      repos: [...new Set(group.map((e) => e.repo).filter((r): r is string => r !== null))].sort(),
      terms,
      nearest,
      covered: nearest !== null && nearest.score >= opts.skillSimilarity,
      match: (others) => nearestTo(c, others.map((s) => ({ skill: s, v: skillVector(s) }))),
    });
  }
  return candidates.sort((a, b) => b.sessions - a.sessions || b.prompts.length - a.prompts.length);
}
