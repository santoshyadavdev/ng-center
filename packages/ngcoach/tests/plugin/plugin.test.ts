import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
// @ts-expect-error plain .mjs helper shipped with the plugin
import { locateNgcoach } from '../../../../plugin/scripts/locate.mjs';

const pluginDir = fileURLToPath(new URL('../../../../plugin', import.meta.url));
const run = join(pluginDir, 'scripts', 'run.mjs');

test('manifest, hooks and marketplace files are valid and consistent', () => {
  const manifest = JSON.parse(readFileSync(join(pluginDir, '.claude-plugin', 'plugin.json'), 'utf8'));
  expect(manifest.name).toBe('ngcoach');
  const hooks = JSON.parse(readFileSync(join(pluginDir, 'hooks', 'hooks.json'), 'utf8')).hooks;
  expect(Object.keys(hooks).sort()).toEqual(['Stop', 'UserPromptSubmit']);
  for (const entry of Object.values(hooks) as Array<Array<{ hooks: Array<{ command: string; timeout: number }> }>>) {
    expect(entry[0]!.hooks[0]!.command).toContain('${CLAUDE_PLUGIN_ROOT}/scripts/run.mjs');
  }
  const market = JSON.parse(readFileSync(new URL('../../../../.claude-plugin/marketplace.json', import.meta.url), 'utf8'));
  expect(market.plugins).toEqual([expect.objectContaining({ name: 'ngcoach', source: './plugin' })]);
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  expect(manifest.version).toBe(pkg.version);
});

test('locateNgcoach prefers a devDependency above the cwd, then PATH, else null', () => {
  const root = mkdtempSync(join(tmpdir(), 'ngc-locate-'));
  const bin = join(root, 'node_modules', 'ngcoach', 'dist', 'bin.js');
  mkdirSync(join(bin, '..'), { recursive: true });
  writeFileSync(bin, '');
  mkdirSync(join(root, 'src', 'app'), { recursive: true });
  expect(locateNgcoach(join(root, 'src', 'app'), { PATH: '' })).toEqual({ command: process.execPath, args: [bin] });

  const pathDir = mkdtempSync(join(tmpdir(), 'ngc-path-'));
  writeFileSync(join(pathDir, 'ngcoach'), '');
  expect(locateNgcoach(tmpdir(), { PATH: pathDir }, 'linux')).toEqual({ command: join(pathDir, 'ngcoach'), args: [] });
  expect(locateNgcoach(tmpdir(), { PATH: '' })).toBeNull();
});

test.skipIf(process.platform === 'win32')('run.mjs passes stdin to ngcoach and prints only its output; silent when ngcoach is missing', () => {
  const pathDir = mkdtempSync(join(tmpdir(), 'ngc-fake-'));
  const fake = join(pathDir, 'ngcoach');
  writeFileSync(fake, `#!/bin/sh\ncat > "${pathDir}/stdin.txt"\necho "$@" > "${pathDir}/args.txt"\necho '{"systemMessage":"hi"}'\n`);
  chmodSync(fake, 0o755);
  const input = JSON.stringify({ cwd: tmpdir(), prompt: 'x' });

  // The fake needs cat and echo from the system folders; ngcoach itself is not installed there.
  const PATH = [pathDir, '/usr/bin', '/bin'].join(':');
  const ok = spawnSync(process.execPath, [run, 'user-prompt'], { input, encoding: 'utf8', env: { PATH } });
  expect(ok.status).toBe(0);
  expect(ok.stdout).toBe('{"systemMessage":"hi"}\n');
  expect(readFileSync(join(pathDir, 'stdin.txt'), 'utf8')).toBe(input);
  expect(readFileSync(join(pathDir, 'args.txt'), 'utf8').trim()).toBe('hook user-prompt');

  const missing = spawnSync(process.execPath, [run, 'user-prompt'], { input, encoding: 'utf8', env: { PATH: '' } });
  expect(missing.status).toBe(0);
  expect(missing.stdout).toBe('');

  const bad = spawnSync(process.execPath, [run, 'user-prompt'], { input: 'nope', encoding: 'utf8', env: { PATH } });
  expect([bad.status, bad.stdout]).toEqual([0, '']);
});

test('/ngcoach:review command has frontmatter, only allows ngcoach review commands, and saves through stdin', () => {
  const md = readFileSync(join(pluginDir, 'commands', 'review.md'), 'utf8');
  const front = /^---\n([\s\S]*?)\n---\n/.exec(md)?.[1] ?? '';
  expect(front).toMatch(/^description: .+/m);
  const allowed = /^allowed-tools: (.+)$/m.exec(front)?.[1] ?? '';
  for (const tool of allowed.split(/,\s*/)) expect(tool).toMatch(/^Bash\((npx )?ngcoach review (export|save):\*\)$/);
  expect(md).toContain("ngcoach review save <<'NGCOACH_REVIEW'");
  expect(md).toContain('Do not edit AGENTS.md yourself');
});

test('run.mjs quotes Windows .cmd shims for the shell', () => {
  const src = readFileSync(run, 'utf8');
  expect(src).toContain('shell ? `"${found.command}"` : found.command');
  expect(src).toMatch(/\\\.\(cmd\|bat\)\$\/i/);
});
