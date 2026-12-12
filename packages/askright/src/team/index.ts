/** Public entry `askright/team`, used by packages/server. */
export * from './protocol.js';
export { appendLineToText, normalizeLine, SECTION as AGENTS_SECTION } from '../suggest/agents-md.js';
export { weaknessScore } from '../report/score.js';
import { ALL_RULES } from '../rules/index.js';

/** Severity and guidance of every rule, so the team server can explain findings without running rules. */
export const RULE_INFO: Readonly<Record<string, { severity: 'info' | 'warn'; guidance: string }>> = Object.fromEntries(
  ALL_RULES.map((r) => [r.id, { severity: r.severity, guidance: r.guidance }]),
);
