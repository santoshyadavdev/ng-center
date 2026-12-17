import type { SkillCandidate } from './group.js';

/** A short kebab-case name from the group's most distinctive words. */
export function draftName(candidate: SkillCandidate): string {
  const words = candidate.terms
    .map((t) => t.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''))
    .filter(Boolean)
    .slice(0, 3);
  return words.length ? words.join('-') : 'repeated-prompt';
}

/**
 * The lines most of the group's prompts share, in the order the latest prompt has them.
 * Lines only one task needed (its file, its error) drop out.
 */
export function sharedLines(candidate: SkillCandidate, share = 0.6): string[] {
  const count = new Map<string, number>();
  const lines = (text: string) => text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 15);
  for (const p of candidate.prompts) for (const l of new Set(lines(p.text))) count.set(l, (count.get(l) ?? 0) + 1);
  const need = Math.max(2, Math.ceil(share * candidate.prompts.length));
  const first = lines(candidate.prompts[0]?.text ?? '');
  return first.filter((l, i) => (count.get(l) ?? 0) >= need && first.indexOf(l) === i);
}

/** A starting SKILL.md for a group no installed skill covers. Meant to be edited, not used as is. */
export function draftSkill(candidate: SkillCandidate, name = draftName(candidate)): string {
  const shared = sharedLines(candidate);
  const body = shared.length
    ? shared.join('\n')
    : // No line is shared, so any prompt text here would come from a single task. Leave only an outline.
      [
        `<!-- The prompts share a topic (${candidate.terms.slice(0, 5).join(', ')}) but no exact wording. Write the steps you keep repeating. -->`,
        '',
        '1. ',
        '2. ',
        '3. ',
      ].join('\n');
  return `---
name: ${name}
description: Use when asked to ${candidate.terms.slice(0, 5).join(', ')}. Drafted by askright from ${candidate.prompts.length} similar prompts in ${candidate.sessions} sessions; rewrite this line to say when the skill applies.
---

# ${name}

<!-- Drafted by askright from prompts you kept writing. Edit it into clear steps before relying on it. -->

${body}
`;
}
