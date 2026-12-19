import { expect, test } from 'vitest';
import { patternRule } from '../../src/rules/pattern-rule.js';
import { EMPTY, event, VITEST } from './helpers.js';

const rule = patternRule({
  id: 'test/todo',
  severity: 'warn',
  guidance: 'Say what to do.',
  match: (text) => text.match(/\bTODO\b/)?.[0] ?? null,
  message: (evidence, profile) => `${evidence} with ${profile.testRunner}`,
});

test('fires with evidence and a dynamic message', () => {
  expect(rule.check(event('finish the TODO here'), VITEST)).toEqual({
    ruleId: 'test/todo',
    severity: 'warn',
    message: 'TODO with vitest',
    evidence: 'TODO',
  });
  expect(rule.check(event('nothing to see'), VITEST)).toBeNull();
});

test('respects when()', () => {
  const r = patternRule({
    id: 'test/when',
    severity: 'info',
    guidance: 'g',
    when: (p) => p.testRunner !== 'none',
    match: (t) => (t.includes('x') ? 'x' : null),
    message: 'm',
  });
  expect(r.check(event('x'), EMPTY)).toBeNull();
  expect(r.check(event('x'), VITEST)?.message).toBe('m');
  expect(r.check(event('y'), VITEST)).toBeNull();
});
