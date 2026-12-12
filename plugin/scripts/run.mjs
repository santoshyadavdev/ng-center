#!/usr/bin/env node
// Hook entry point. Reads the hook JSON from stdin, hands it to the installed askright CLI, and prints only what
// askright prints. If askright is not installed or fails, it stays silent and exits 0 so the prompt is never blocked.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { locateAskright } from './locate.mjs';

const event = process.argv[2];
let input = '';
try {
  input = readFileSync(0, 'utf8');
} catch {
  process.exit(0);
}
let cwd;
try {
  cwd = JSON.parse(input).cwd;
} catch {
  process.exit(0);
}
const found = locateAskright(cwd);
if (!found || (event !== 'user-prompt' && event !== 'stop')) process.exit(0);
// npm's Windows shims (.cmd) only run through the shell, which splits an unquoted path at spaces
// (C:\Users\Jane Doe\...). Quote it; the other arguments are fixed words.
const shell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(found.command);
const result = spawnSync(shell ? `"${found.command}"` : found.command, [...found.args, 'hook', event], {
  input,
  encoding: 'utf8',
  timeout: event === 'stop' ? 25_000 : 8_000,
  shell,
});
if (result.status === 0 && result.stdout) process.stdout.write(result.stdout);
process.exit(0);
