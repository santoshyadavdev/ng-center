import { existsSync } from 'node:fs';
import { delimiter, dirname, join, resolve } from 'node:path';

/**
 * Find the askwell CLI for a hook call:
 * 1. `node_modules/askwell/dist/bin.js` in the session's folder or any folder above it (a devDependency).
 * 2. An `askwell` executable on PATH (a global install).
 * Returns the command and its leading arguments, or null if askwell is not installed.
 */
export function locateAskwell(cwd, env = process.env, platform = process.platform) {
  if (cwd) {
    for (let dir = resolve(cwd); ; dir = dirname(dir)) {
      const bin = join(dir, 'node_modules', 'askwell', 'dist', 'bin.js');
      if (existsSync(bin)) return { command: process.execPath, args: [bin] };
      if (dirname(dir) === dir) break;
    }
  }
  const names = platform === 'win32' ? ['askwell.cmd', 'askwell.exe', 'askwell'] : ['askwell'];
  for (const dir of (env.PATH ?? env.Path ?? '').split(delimiter)) {
    if (!dir) continue;
    for (const name of names) {
      const file = join(dir, name);
      if (existsSync(file)) return { command: file, args: [] };
    }
  }
  return null;
}
