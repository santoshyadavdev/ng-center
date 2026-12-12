/**
 * Remove people's names from prompt text before it goes to the team server (spec §8.3). Approximate by design:
 * it misses some names and removes some words that aren't names.
 */
export const NAME = '[NAME]';

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const EMAIL = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const HONORIFIC = /\b(?:Mr|Mrs|Ms|Mx|Dr|Prof)\.?\s+[A-Z][\p{L}'-]+(?:\s+[A-Z][\p{L}'-]+)?/gu;
/** "ask Priya", "thanks Jan de Vries", "cc Sam": a verb that is usually followed by a person. */
const ADDRESSED = /\b(ask|asked|tell|told|ping|pinged|cc|thanks|thank you|according to|reviewed by|written by|assigned to)\s+((?:[A-Z][\p{L}'-]+)(?:\s+(?:[A-Z][\p{L}'-]+|de|van|von|der|da|di|le)){0,3})/gu;
/** Capitalized words after those verbs that are tools or products, not people. */
const NOT_PEOPLE = new Set(
  'Claude Copilot Cursor Codex Gemini ChatGPT GPT Angular React Vue Svelte Node TypeScript JavaScript GitHub Git Google Microsoft Apple Linux Windows Docker Postgres SQLite Jest Vitest Karma Jasmine Nx Vite Webpack Chrome Firefox Safari Slack Jira AWS Azure Cloudflare NgRx RxJS The This That It Me Us Them You Everyone Team QA Product Design Support'.split(' '),
);

/** Variants to look for: the full name, the login, and each part of a multi-word name (3+ letters). */
export function nameTerms(names: string[]): string[] {
  const terms = new Set<string>();
  for (const raw of names) {
    const name = raw.trim();
    if (name.length < 2) continue;
    terms.add(name);
    if (/\s/.test(name)) for (const part of name.split(/\s+/)) if (part.length >= 3 && /^\p{Lu}/u.test(part)) terms.add(part);
  }
  return [...terms].sort((a, b) => b.length - a.length);
}

export function removeNames(text: string, names: string[]): string {
  let out = text.replace(EMAIL, NAME);
  const terms = nameTerms(names);
  if (terms.length) {
    // Logins and full names are matched case-insensitively; single name parts only when capitalized.
    for (const term of terms) {
      const caseless = !/^\p{Lu}[\p{Ll}'-]+$/u.test(term);
      // `@` is allowed before a name, so `@psharma` mentions are replaced too; emails were handled above.
      const re = new RegExp(`(?<![\\p{L}\\p{N}_/.-])${escape(term)}(?![\\p{L}\\p{N}_-])`, caseless ? 'giu' : 'gu');
      out = out.replace(re, NAME);
    }
  }
  out = out.replace(HONORIFIC, NAME);
  out = out.replace(ADDRESSED, (whole, verb: string, who: string) => {
    const first = who.split(/\s+/)[0]!;
    return NOT_PEOPLE.has(first) ? whole : `${verb} ${NAME}`;
  });
  return out;
}
