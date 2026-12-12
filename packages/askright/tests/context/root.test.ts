import { symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { repoRoot } from '../../src/context/index.js';
import { tempRepo } from '../helpers/repo.js';

const ng20 = fileURLToPath(new URL('../fixtures/repos/ng20-standalone', import.meta.url));
const angularPkg = JSON.stringify({ dependencies: { '@angular/core': '^20.0.0' } });
const plainPkg = JSON.stringify({ name: 'plain' });
// A home folder that is never an ancestor of the temp repos.
const HOME = '/nonexistent-home';

test('a repo without package.json resolves to the git top-level', () => {
  const root = tempRepo({ 'pyproject.toml': '', 'pkg/mod/': '' });
  expect(repoRoot(root, HOME)).toBe(root);
  expect(repoRoot(join(root, 'pkg/mod'), HOME)).toBe(root);
});

test('outside any git repo returns null, even with a package.json', () => {
  expect(repoRoot(tempRepo({ 'package.json': plainPkg }, { git: false }), HOME)).toBeNull();
  expect(repoRoot(tempRepo({ 'notes/': '' }, { git: false }), HOME)).toBeNull();
});

test('a .git file (worktree or submodule) marks the git top-level', () => {
  const root = tempRepo({ '.git': 'gitdir: /elsewhere', 'src/': '' }, { git: false });
  expect(repoRoot(join(root, 'src'), HOME)).toBe(root);
});

test('a subfolder of a copied fixture resolves to the folder with package.json', () => {
  const root = tempRepo({}, { fixture: ng20 });
  expect(repoRoot(join(root, 'src', 'app'), HOME)).toBe(root);
  expect(repoRoot(`${root}/src/`, HOME)).toBe(root);
});

test('prefers an Angular ancestor over a nearer plain package.json (Nx apps/web)', () => {
  const root = tempRepo({ 'package.json': angularPkg, 'apps/web/package.json': plainPkg, 'apps/web/src/app/': '' });
  expect(repoRoot(join(root, 'apps/web/src/app'), HOME)).toBe(root);
});

test('angular.json marks an Angular root even without @angular/core', () => {
  const root = tempRepo({ 'package.json': plainPkg, 'angular.json': '{}', 'libs/ui/package.json': plainPkg, 'libs/ui/src/': '' });
  expect(repoRoot(join(root, 'libs/ui/src'), HOME)).toBe(root);
});

test('falls back to the nearest package.json when no Angular ancestor exists', () => {
  const root = tempRepo({ 'package.json': plainPkg, 'pkg/package.json': plainPkg, 'pkg/src/': '' });
  expect(repoRoot(join(root, 'pkg/src'), HOME)).toBe(join(root, 'pkg'));
});

test('ignores package.json files above the git top-level', () => {
  const outer = tempRepo({ 'package.json': angularPkg, 'tool/.git/': '', 'tool/src/': '' }, { git: false });
  expect(repoRoot(join(outer, 'tool/src'), HOME)).toBe(join(outer, 'tool'));
  const outer2 = tempRepo({ 'package.json': plainPkg, 'tool/.git/': '', 'tool/package.json': plainPkg }, { git: false });
  expect(repoRoot(join(outer2, 'tool'), HOME)).toBe(join(outer2, 'tool'));
});

test('the home folder is never a repo, even when it contains .git', () => {
  const home = tempRepo({ 'package.json': plainPkg, 'notes/deep/': '' });
  expect(repoRoot(home, home)).toBeNull();
  expect(repoRoot(join(home, 'notes/deep'), home)).toBeNull();
});

test('a repo inside the home folder still resolves', () => {
  const home = tempRepo({ 'code/app/.git/': '', 'code/app/src/': '' }, { git: false });
  expect(repoRoot(join(home, 'code/app/src'), home)).toBe(join(home, 'code/app'));
});

test('a symlinked path resolves to the same physical repo', () => {
  const root = tempRepo({ 'src/': '' });
  const link = `${root}-link`;
  symlinkSync(root, link);
  expect(repoRoot(join(link, 'src'), HOME)).toBe(root);
});
