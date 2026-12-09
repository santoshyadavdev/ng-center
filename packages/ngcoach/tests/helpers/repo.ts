import { cpSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Create a temp folder with the given files. Keys ending in `/` create folders.
 * Unless `git: false`, the folder also gets a `.git/` directory so it counts as a repo.
 * `fixture` copies a fixture folder in first.
 */
export function tempRepo(files: Record<string, string> = {}, opts: { fixture?: string; git?: boolean } = {}): string {
  // Physical path (macOS tmpdir is behind a symlink), matching what repoRoot returns.
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'ngc-repo-')));
  if (opts.fixture) cpSync(opts.fixture, root, { recursive: true });
  if (opts.git !== false) mkdirSync(join(root, '.git'), { recursive: true });
  for (const [path, content] of Object.entries(files)) {
    if (path.endsWith('/')) {
      mkdirSync(join(root, path), { recursive: true });
    } else {
      mkdirSync(join(root, path, '..'), { recursive: true });
      writeFileSync(join(root, path), content);
    }
  }
  return root;
}
