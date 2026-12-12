import { describe, expect, test } from 'vitest';
import { GENERIC_RULES } from '../../src/rules/generic.js';
import { ALL_RULES, runRules } from '../../src/rules/index.js';
import { EMPTY, event } from './helpers.js';

const fired = (text: string, followUps: string[] = []) =>
  runRules(event(text, followUps), EMPTY, GENERIC_RULES).map((f) => f.ruleId);

describe('generic rules', () => {
  test.each([
    ['fix it', ['gen/vague-request']],
    ['add a delete button to the user list', ['gen/no-target', 'gen/no-acceptance']],
    ['add a delete button to `UserListComponent`', ['gen/no-acceptance']],
    ['add a delete button to src/app/users/list.ts so that admins can remove users', []],
    ['Refactor CartService; it must keep the public API and tests should pass', []],
    ['explain how dependency injection works in this repository please', []],
  ])('%s', (text, expected) => {
    expect(fired(text)).toEqual(expected);
  });

  test.each(['sounds good', 'yes please', 'looks good', 'B', 'are you there ?', 'ok', 'LGTM!', 'yes, go ahead', 'thanks', '2', 'option 3', 'continue', 'proceed please'])(
    'short conversational reply is not a vague request: %s',
    (text) => {
      expect(fired(text)).not.toContain('gen/vague-request');
    },
  );

  test.each(['fix it', 'make it faster', 'update the tests', 'it is broken'])('short request is still vague: %s', (text) => {
    expect(fired(text)).toContain('gen/vague-request');
  });

  test.each([
    ['remove the old banner from the home page', ['gen/no-target', 'gen/no-acceptance']],
    ['rename the cart service to basket everywhere in the app', ['gen/no-target', 'gen/no-acceptance']],
  ])('more request verbs are checked: %s', (text, expected) => {
    expect(fired(text)).toEqual(expected);
  });

  test.each([
    ["the checkout page is broken again, can you look at it", 'broken'],
    ['login fails on Safari since this morning, please look', 'fails'],
    ['the build is not working after the upgrade to Angular 20', 'not working'],
    ['I keep getting an error when I open the cart page', 'getting an error'],
    ['Fix the error on the checkout page after login', 'Fix the error'],
    ['the build is broken since I changed `app.ts` yesterday', 'broken'],
  ])('fix-without-error: %s', (text, word) => {
    const f = runRules(event(text), EMPTY, GENERIC_RULES).find((x) => x.ruleId === 'gen/fix-without-error');
    expect(f?.evidence).toBe(word);
  });

  test.each([
    'the build fails with `TS2345: Argument of type string`',
    'the build fails:\n```\nsrc/app/cart.ts(12,5): Argument of type string\n```',
    'login fails with TypeError: cannot read properties of undefined',
    'the test is failing: NG0100 expression changed after it was checked',
    'checkout is broken, the API returns 500 for every order',
    'the page is broken, it says "Cannot match any routes" in the console',
    'explain how error handling works in this app please',
  ])('no fix-without-error when the error is shown or nothing is failing: %s', (text) => {
    expect(fired(text)).not.toContain('gen/fix-without-error');
  });

  test.each([
    ['Add a footer, then update the header and also fix the login redirect', 'add, update, fix'],
    ['1. add a footer\n2. remove the banner\n3. rename CartService', 'add, remove, rename'],
    ['Add a footer, update the header, and remove the banner', 'add, update, remove'],
  ])('multiple-tasks: %s', (text, verbs) => {
    const f = runRules(event(text), EMPTY, GENERIC_RULES).find((x) => x.ruleId === 'gen/multiple-tasks');
    expect(f).toMatchObject({ severity: 'info', evidence: verbs });
  });

  test('two tasks, or verbs inside one sentence, are not multiple tasks', () => {
    expect(fired('Add a footer and update the header in `app.html`')).not.toContain('gen/multiple-tasks');
    expect(fired('Make the button create and delete rows in `grid.ts`')).not.toContain('gen/multiple-tasks');
  });

  test('repeated corrections', () => {
    expect(fired('explain how routing works in this app please', ['no', 'still wrong'])).toEqual([
      'gen/repeated-correction',
    ]);
    expect(fired('explain how routing works in this app please', ['no'])).toEqual([]);
  });
});

test('every rule id is unique and has guidance', () => {
  const ids = ALL_RULES.map((r) => r.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const r of ALL_RULES) expect(r.guidance.length).toBeGreaterThan(10);
});
