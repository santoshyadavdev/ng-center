import { readdirSync, readFileSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { agentsHasLine, appendAgentsLine } from '../../src/suggest/agents-md.js';
import { tempRepo } from '../helpers/repo.js';

test('creates AGENTS.md with the askright section', () => {
  const repo = tempRepo();
  expect(appendAgentsLine(repo, 'Use inject().')).toBe(true);
  expect(readFileSync(join(repo, 'AGENTS.md'), 'utf8')).toBe('# AGENTS.md\n\n## Learned from askright\n\n- Use inject().\n');
});

test('adds a section to an existing file and appends inside it before the next heading', () => {
  const repo = tempRepo({ 'AGENTS.md': '# Rules\n\n- Be nice\n' });
  appendAgentsLine(repo, 'First');
  expect(readFileSync(join(repo, 'AGENTS.md'), 'utf8')).toBe('# Rules\n\n- Be nice\n\n## Learned from askright\n\n- First\n');
  const withNext = tempRepo({ 'AGENTS.md': '# Rules\n\n## Learned from askright\n\n- First\n\n## Other\n\n- x\n' });
  appendAgentsLine(withNext, 'Second');
  expect(readFileSync(join(withNext, 'AGENTS.md'), 'utf8')).toBe('# Rules\n\n## Learned from askright\n\n- First\n- Second\n\n## Other\n\n- x\n');
});

test('does not add a line that is already there, ignoring case and list markers', () => {
  const repo = tempRepo({ 'AGENTS.md': '* use INJECT()  for DI\n' });
  expect(agentsHasLine(repo, 'Use inject() for DI')).toBe(true);
  expect(appendAgentsLine(repo, '- Use inject() for DI')).toBe(false);
  expect(readFileSync(join(repo, 'AGENTS.md'), 'utf8')).toBe('* use INJECT()  for DI\n');
});

test('writes the whole file in one step and refuses to follow a symbolic link', () => {
  const repo = tempRepo({ 'CLAUDE.md': '# Claude\n' });
  appendAgentsLine(repo, 'One');
  expect(readdirSync(repo).filter((f) => f.includes('.tmp'))).toEqual([]);
  const linked = tempRepo({ 'CLAUDE.md': '# Claude\n' });
  symlinkSync(join(linked, 'CLAUDE.md'), join(linked, 'AGENTS.md'));
  expect(() => appendAgentsLine(linked, 'One')).toThrow(/symbolic link/);
  expect(readFileSync(join(linked, 'CLAUDE.md'), 'utf8')).toBe('# Claude\n');
});
