import semver from 'semver';
import type { ProjectProfile } from '../core/index.js';
import type { Store } from '../store/index.js';
import { agentsHasLine } from './agents-md.js';

/**
 * AGENTS.md lines for Angular rules: when the same mistake keeps coming back, the agent should be told once,
 * in AGENTS.md, instead of in every prompt. Generic prompt-quality rules have no AGENTS.md line.
 */
export function ruleLine(ruleId: string, profile: ProjectProfile): string | null {
  // Findings can come from before the project changed, so each line is checked against the project as it is now.
  const major = profile.angularVersion && semver.valid(semver.coerce(profile.angularVersion)) ? semver.major(semver.coerce(profile.angularVersion)!) : null;
  switch (ruleId) {
    case 'ng/control-flow':
      return !profile.controlFlow ? null : 'Use built-in control flow in templates (`@if`, `@for` with `track`, `@switch`), not `*ngIf`, `*ngFor` or `*ngSwitch`.';
    case 'ng/standalone':
      return !profile.standalone ? null : 'This project uses standalone components. Do not create NgModules; list dependencies in the component `imports`.';
    case 'ng/signal-io':
      return !profile.signals ? null : 'Use `input()`, `output()` and `model()` for component inputs and outputs, not `@Input`, `@Output` or `EventEmitter`.';
    case 'ng/inject-fn':
      return 'Use `inject()` for dependency injection instead of constructor parameters.';
    case 'ng/zoneless':
      return !profile.zoneless ? null : 'This app is zoneless. Do not use `NgZone` or rely on zone.js; use signals to trigger change detection.';
    case 'ng/test-runner':
      return profile.testRunner === 'none' ? null : `Unit tests run with ${profile.testRunner === 'karma' ? 'Karma and Jasmine' : profile.testRunner[0]!.toUpperCase() + profile.testRunner.slice(1)}.`;
    case 'ng/version-unstated':
      return major === null ? null : `This project uses Angular ${major}. Write code for that version.`;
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
