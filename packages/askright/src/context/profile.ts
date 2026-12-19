import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ProjectProfile, TestRunner } from '../core/index.js';

export const EMPTY_PROFILE: ProjectProfile = Object.freeze({ testRunner: 'none' }) as ProjectProfile;

function readText(file: string): string {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

function readJson(file: string): Record<string, unknown> | null {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** The JavaScript test runner named in package.json, most specific first. */
function jsRunner(repo: string): TestRunner | null {
  const pkg = readJson(join(repo, 'package.json'));
  if (!pkg) return null;
  const deps: Record<string, unknown> = {
    ...(pkg.dependencies as Record<string, unknown> | undefined),
    ...(pkg.devDependencies as Record<string, unknown> | undefined),
  };
  if (deps.vitest) return 'vitest';
  if (deps.jest) return 'jest';
  if (deps.mocha) return 'mocha';
  if (deps.jasmine || deps['jasmine-core'] || deps.karma) return 'jasmine';
  return null;
}

/** The Ruby test runner named in the Gemfile. */
function rubyRunner(repo: string): TestRunner | null {
  const gemfile = readText(join(repo, 'Gemfile'));
  if (/^\s*gem\s+['"]rspec(-rails)?['"]/m.test(gemfile)) return 'rspec';
  if (/^\s*gem\s+['"]minitest['"]/m.test(gemfile)) return 'minitest';
  return null;
}

/** What askright knows about a repo: read from its manifests, for any stack. */
export function buildProfile(repo: string): ProjectProfile {
  return { testRunner: jsRunner(repo) ?? rubyRunner(repo) ?? 'none' };
}
