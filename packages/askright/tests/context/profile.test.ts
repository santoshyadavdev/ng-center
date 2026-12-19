import { expect, test } from 'vitest';
import { buildProfile } from '../../src/context/index.js';
import { tempRepo } from '../helpers/repo.js';

const pkg = (devDependencies: Record<string, string>) => JSON.stringify({ devDependencies });

test.each([
  ['vitest', { 'package.json': pkg({ vitest: '^3', jest: '^29' }) }],
  ['jest', { 'package.json': pkg({ jest: '^29' }) }],
  ['mocha', { 'package.json': pkg({ mocha: '^10' }) }],
  ['jasmine', { 'package.json': pkg({ karma: '^6', 'jasmine-core': '^5' }) }],
  ['rspec', { Gemfile: "source 'https://rubygems.org'\ngroup :test do\n  gem 'rspec-rails'\nend\n" }],
  ['minitest', { Gemfile: 'gem "minitest"\n' }],
  ['none', { 'pyproject.toml': '' }],
  ['none', { 'package.json': '{ not json' }],
])('detects %s', (runner, files) => {
  expect(buildProfile(tempRepo(files))).toEqual({ testRunner: runner });
});
