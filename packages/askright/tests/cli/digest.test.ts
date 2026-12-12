import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { cmdDigest } from '../../src/cli/digest.js';
import { main } from '../../src/cli/main.js';
import { UsageError } from '../../src/cli/shared.js';
import { repoDbPath } from '../../src/config/paths.js';
import { Store } from '../../src/store/index.js';
import { tempRepo } from '../helpers/repo.js';

test('digest text and json for the last 24 hours', () => {
  const repo = tempRepo();
  main(['init'], () => {}, { ASKRIGHT_HOME: mkdtempSync(join(tmpdir(), 'ngc-dg-')) }, repo);
  const store = new Store(repoDbPath(repo));
  store.saveEvent(
    { id: 'a1', agent: 'claude-code', sessionId: 's', timestamp: '2026-12-10T10:00:00.000Z', repo, text: 'fix it', followUps: [], outcome: 'accepted' },
    [{ ruleId: 'gen/vague-request', severity: 'warn', message: 'm', evidence: 'fix it' }],
  );
  store.close();
  const out: string[] = [];
  const now = new Date('2026-12-10T12:00:00.000Z');
  expect(cmdDigest([], (s) => void out.push(s), repo, undefined, now)).toBe(0);
  const text = out.join('');
  expect(text).toContain('askright digest: last 24h');
  expect(text).toContain('1 prompt, average score 1');
  expect(text).toContain('gen/vague-request');
  expect(text).toContain('/askright:review');

  out.length = 0;
  cmdDigest(['--json', '--since', '7d'], (s) => void out.push(s), repo, undefined, now);
  expect(JSON.parse(out.join(''))).toMatchObject({ prompts: 1, trend: 'no-data' });

  expect(() => cmdDigest(['--since', 'soon'], () => {}, repo, undefined, now)).toThrow(/--since/);
  expect(() => cmdDigest(['--since', '80000000d'], () => {}, repo, undefined, now)).toThrow(UsageError);

  out.length = 0;
  cmdDigest(['--since', '2026-12-01'], (s) => void out.push(s), repo, undefined, now);
  expect(out.join('')).toContain('askright digest: since 2026-12-01\n');
  expect(out.join('')).not.toContain('last since');
});
