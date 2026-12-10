// Set one version everywhere that ships (spec §12.3): the npm package, the server and dashboard images, the plugin.
//   node scripts/set-version.mjs 0.3.0
import { readFileSync, writeFileSync } from 'node:fs';

export const VERSIONED_FILES = [
  'package.json',
  'packages/ngcoach/package.json',
  'packages/server/package.json',
  'packages/dashboard/package.json',
  'plugin/.claude-plugin/plugin.json',
];

const version = process.argv[2];
if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version ?? '')) {
  console.error('Usage: node scripts/set-version.mjs <semver>, e.g. 0.3.0');
  process.exit(2);
}
const root = new URL('../', import.meta.url);
for (const file of VERSIONED_FILES) {
  const url = new URL(file, root);
  const json = JSON.parse(readFileSync(url, 'utf8'));
  json.version = version;
  writeFileSync(url, `${JSON.stringify(json, null, 2)}\n`);
  console.log(`${file}: ${version}`);
}
console.log('Then update CHANGELOG.md and run pnpm install to refresh the lockfile.');
