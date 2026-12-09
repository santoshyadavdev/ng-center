import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { agentHome, isInitialized, ngcoachHome, repoDataDir, repoDbPath, statePath } from '../../src/config/paths.js';
import { tempRepo } from '../helpers/repo.js';

test('machine paths default to the home directory', () => {
  expect(ngcoachHome({})).toBe(join(homedir(), '.ngcoach'));
  expect(agentHome({})).toBe(homedir());
  expect(statePath({})).toBe(join(homedir(), '.ngcoach', 'state.db'));
});

test('machine paths honour env overrides', () => {
  const env = { NGCOACH_HOME: '/tmp/ngc', NGCOACH_AGENT_HOME: '/tmp/agents' };
  expect(ngcoachHome(env)).toBe('/tmp/ngc');
  expect(agentHome(env)).toBe('/tmp/agents');
  expect(statePath(env)).toBe(join('/tmp/ngc', 'state.db'));
});

test('repo paths live under .ngcoach/data', () => {
  expect(repoDataDir('/work/app')).toBe(join('/work/app', '.ngcoach', 'data'));
  expect(repoDbPath('/work/app')).toBe(join('/work/app', '.ngcoach', 'data', 'ngcoach.db'));
});

test('a repo is initialized once its database exists', () => {
  const repo = tempRepo();
  expect(isInitialized(repo)).toBe(false);
  mkdirSync(repoDataDir(repo), { recursive: true });
  expect(isInitialized(repo)).toBe(false);
  writeFileSync(repoDbPath(repo), '');
  expect(isInitialized(repo)).toBe(true);
});
