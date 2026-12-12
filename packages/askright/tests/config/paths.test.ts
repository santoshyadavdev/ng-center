import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { agentHome, isInitialized, askrightHome, repoDataDir, repoDbPath, statePath } from '../../src/config/paths.js';
import { tempRepo } from '../helpers/repo.js';

test('machine paths default to the home directory', () => {
  expect(askrightHome({})).toBe(join(homedir(), '.askright'));
  expect(agentHome({})).toBe(homedir());
  expect(statePath({})).toBe(join(homedir(), '.askright', 'state.db'));
});

test('machine paths honour env overrides', () => {
  const env = { ASKRIGHT_HOME: '/tmp/ngc', ASKRIGHT_AGENT_HOME: '/tmp/agents' };
  expect(askrightHome(env)).toBe('/tmp/ngc');
  expect(agentHome(env)).toBe('/tmp/agents');
  expect(statePath(env)).toBe(join('/tmp/ngc', 'state.db'));
});

test('repo paths live under .askright/data', () => {
  expect(repoDataDir('/work/app')).toBe(join('/work/app', '.askright', 'data'));
  expect(repoDbPath('/work/app')).toBe(join('/work/app', '.askright', 'data', 'askright.db'));
});

test('a repo is initialized once its database exists', () => {
  const repo = tempRepo();
  expect(isInitialized(repo)).toBe(false);
  mkdirSync(repoDataDir(repo), { recursive: true });
  expect(isInitialized(repo)).toBe(false);
  writeFileSync(repoDbPath(repo), '');
  expect(isInitialized(repo)).toBe(true);
});

test('local settings lock: an update waits for a held lock, clears a stale one, and removes its own', async () => {
    const { mkdirSync, utimesSync, writeFileSync, existsSync, mkdtempSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { localSettingsPath, readLocalSettings, updateLocalSettings } = await import('../../src/config/local.js');
    const repo = mkdtempSync(join(tmpdir(), 'askright-lock-'));
    const lock = `${localSettingsPath(repo)}.lock`;
    mkdirSync(join(repo, '.askright', 'data'), { recursive: true });

    // Held by a live process: the update gives up rather than writing over it.
    writeFileSync(lock, '');
    expect(() => updateLocalSettings(repo, { hints: true })).toThrow(/locked/);
    expect(readLocalSettings(repo).hints).toBe(false);

    // Left by a process that died: removed, then the update goes ahead.
    const old = new Date(Date.now() - 60_000);
    utimesSync(lock, old, old);
    updateLocalSettings(repo, { mode: 'share' });
    updateLocalSettings(repo, { hints: true });
    expect(readLocalSettings(repo)).toMatchObject({ mode: 'share', hints: true });
    expect(existsSync(lock)).toBe(false);
  });
