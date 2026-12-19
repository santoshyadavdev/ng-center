import type { ProjectProfile, TestRunner } from '../core/index.js';
import type { Store } from '../store/index.js';
import { agentsHasLine } from './agents-md.js';

const RUNNER_NAME: Record<Exclude<TestRunner, 'none'>, string> = {
  vitest: 'Vitest',
  jest: 'Jest',
  mocha: 'Mocha',
  jasmine: 'Jasmine',
  rspec: 'RSpec',
  minitest: 'Minitest',
};

/**
 * AGENTS.md lines for rules about the project: when the same mistake keeps coming back, the agent should be told
 * once, in AGENTS.md, instead of in every prompt. Prompt-quality rules have no AGENTS.md line.
 */
export function ruleLine(ruleId: string, profile: ProjectProfile): string | null {
  // Findings can come from before the project changed, so each line is checked against the project as it is now.
  switch (ruleId) {
    case 'gen/test-runner':
      return profile.testRunner === 'none' ? null : `Unit tests run with ${RUNNER_NAME[profile.testRunner]}. Do not add another test runner.`;
    default:
      return null;
  }
}

/** A rule must fire this many times in the last 30 days before its line is suggested. */
export const RULE_THRESHOLD = 3;

/** Add pending suggestions for rules that keep firing. Returns how many were added. */
export function refreshRuleSuggestions(store: Store, repo: string, profile: ProjectProfile, now: Date = new Date()): number {
  const since = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const counts = new Map<string, number>();
  for (const e of store.listEvents({ since })) for (const f of e.findings) counts.set(f.ruleId, (counts.get(f.ruleId) ?? 0) + 1);
  let added = 0;
  for (const [ruleId, count] of counts) {
    if (count < RULE_THRESHOLD) continue;
    const line = ruleLine(ruleId, profile);
    if (!line || agentsHasLine(repo, line)) continue;
    const reason = `${ruleId} came up in ${count} prompts in the last 30 days.`;
    if (store.addSuggestion({ line, reason, source: 'rule', ruleId }, now) !== null) added++;
  }
  return added;
}
