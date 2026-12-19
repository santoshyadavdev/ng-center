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
  expect(ids('replace karma with vitest in `cart.test.ts`')).toEqual([]);
  expect(ids('remove jest from `package.json`')).toEqual([]);
  expect(ids('convert the jest specs in `cart.test.ts` to vitest')).toEqual([]);
  expect(ids('use vitest instead of jest for `cart.ts`')).toEqual([]);
  expect(ids('write jest tests for `cart.ts`', EMPTY)).toEqual([]);
});

test('moves toward the rival runner, or mentions alongside the own runner, are still flagged', () => {
  expect(ids('replace vitest with jest in `cart.test.ts`')[0]?.evidence).toBe('jest');
  expect(ids('switch to jest for `cart.test.ts`')[0]?.evidence).toBe('jest');
  expect(ids('write jest tests with vitest mocks for `cart.ts`')[0]?.evidence).toBe('jest');
  expect(ids('use jest instead of vitest for `cart.ts`')[0]?.evidence).toBe('jest');
});

test('backtick-quoted runner names are recognised as a move away', () => {
  expect(ids('switch from `jest` to `vitest` in `cart.test.ts`')).toEqual([]);
  expect(ids('replace `karma` with `vitest`')).toEqual([]);
  expect(ids('remove `jest` from `package.json`')).toEqual([]);
});

test('a move verb about something else does not hide the wrong runner', () => {
  expect(ids('refactor `cart.ts` and write jest tests for it')[0]?.evidence).toBe('jest');
  expect(ids('migrate `cart.ts` to ESM, then add jest tests')[0]?.evidence).toBe('jest');
  expect(ids('remove the dead code in `cart.ts` and cover it with jest')[0]?.evidence).toBe('jest');
});
