import { existsSync } from 'node:fs';
import { delimiter, dirname, join, resolve } from 'node:path';

/**
 * Find the ngcoach CLI for a hook call:
 * 1. `node_modules/ngcoach/dist/bin.js` in the session's folder or any folder above it (a devDependency).
 * 2. An `ngcoach` executable on PATH (a global install).
 * Returns the command and its leading arguments, or null if ngcoach is not installed.
 */
export function locateNgcoach(cwd, env = process.env, platform = process.platform) {
  if (cwd) {
    for (let dir = resolve(cwd); ; dir = dirname(dir)) {
      const bin = join(dir, 'node_modules', 'ngcoach', 'dist', 'bin.js');
      if (existsSync(bin)) return { command: process.execPath, args: [bin] };
      if (dirname(dir) === dir) break;
    }
  }
  const names = platform === 'win32' ? ['ngcoach.cmd', 'ngcoach.exe', 'ngcoach'] : ['ngcoach'];
  for (const dir of (env.PATH ?? env.Path ?? '').split(delimiter)) {
    if (!dir) continue;
    for (const name of names) {
      const file = join(dir, name);
      if (existsSync(file)) return { command: file, args: [] };
    }
  }
  return null;
}
