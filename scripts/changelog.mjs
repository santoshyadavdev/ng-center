// Release notes wait in CHANGELOG.md under "## Unreleased" until a release names them. The Release button
// (.github/workflows/prepare-release.yml) runs both commands:
//   node scripts/changelog.mjs release 0.3.2 2026-12-20   # "## Unreleased" becomes "## 0.3.2 (2026-12-20)"
//   node scripts/changelog.mjs notes 0.3.2                # print 0.3.2's notes, for the GitHub release
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The text after a heading line, up to the next "## " heading. */
function sectionBody(text, headingEnd) {
  const rest = text.slice(headingEnd);
  const next = rest.search(/^## /m);
  return next === -1 ? rest : rest.slice(0, next);
}

/** Renames "## Unreleased" to "## <version> (<date>)". Throws if there are no notes to release. */
export function releaseChangelog(text, version, date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`Date must look like 2026-12-20, got "${date}".`);
  if (new RegExp(`^## ${escape(version)}(?: |$)`, 'm').test(text)) {
    throw new Error(`CHANGELOG.md already has a section for ${version}.`);
  }
  const heading = /^## Unreleased[ \t]*\r?\n/m.exec(text);
  if (!heading) throw new Error('CHANGELOG.md has no "## Unreleased" section. Add this release\'s notes under one.');
  const end = heading.index + heading[0].length;
  if (!sectionBody(text, end).trim()) throw new Error('"## Unreleased" in CHANGELOG.md is empty. Add this release\'s notes.');
  return `${text.slice(0, heading.index)}## ${version} (${date})\n${text.slice(end)}`;
}

/** The notes under "## <version> …", without the heading. */
export function releaseNotes(text, version) {
  const heading = new RegExp(`^## ${escape(version)}(?: .*)?\\r?\\n`, 'm').exec(text);
  if (!heading) throw new Error(`CHANGELOG.md has no section for ${version}.`);
  const notes = sectionBody(text, heading.index + heading[0].length).trim();
  if (!notes) throw new Error(`The ${version} section in CHANGELOG.md is empty.`);
  return `${notes}\n`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, version, date] = process.argv.slice(2);
  const file = new URL('../CHANGELOG.md', import.meta.url);
  try {
    if (command === 'release' && version && date) {
      writeFileSync(file, releaseChangelog(readFileSync(file, 'utf8'), version, date));
      console.log(`CHANGELOG.md: "## Unreleased" is now "## ${version} (${date})"`);
    } else if (command === 'notes' && version) {
      process.stdout.write(releaseNotes(readFileSync(file, 'utf8'), version));
    } else {
      console.error('Usage: node scripts/changelog.mjs release <version> <yyyy-mm-dd> | notes <version>');
      process.exit(2);
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
