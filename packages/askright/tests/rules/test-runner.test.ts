import { expect, test } from 'vitest';
import { runRules } from '../../src/rules/index.js';
import { EMPTY, event, RSPEC, VITEST } from './helpers.js';

const ids = (text: string, profile = VITEST) => runRules(event(text), profile).filter((f) => f.ruleId === 'gen/test-runner');

test('flags a rival runner from the same ecosystem', () => {
  expect(ids('write jest tests for `cart.ts`')).toEqual([
    { ruleId: 'gen/test-runner', severity: 'warn', message: 'Mentioned jest, but this project tests with vitest.', evidence: 'jest' },
  ]);
  expect(ids('add a Karma spec for `cart.ts`')[0]?.evidence).toBe('Karma');
  expect(ids('add minitest coverage for `cart.rb`', RSPEC)[0]?.message).toBe('Mentioned minitest, but this project tests with rspec.');
});

test('stays quiet for the project runner, other ecosystems, migrations and unknown projects', () => {
  expect(ids('write vitest tests for `cart.ts`')).toEqual([]);
  expect(ids('write jest tests for `cart.ts`', RSPEC)).toEqual([]);
  expect(ids('migrate the jest tests in `cart.test.ts` to vitest')).toEqual([]);
  expect(ids('switch from jest to vitest in `cart.test.ts`')).toEqual([]);
  expect(ids('write jest tests for `cart.ts`', EMPTY)).toEqual([]);
});
