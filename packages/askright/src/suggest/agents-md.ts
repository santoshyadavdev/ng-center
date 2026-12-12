import { existsSync, lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const AGENTS_FILE = 'AGENTS.md';
export const SECTION = '## Learned from askright';

export const agentsPath = (repo: string) => join(repo, AGENTS_FILE);

/** Compare lines without list markers, case or surrounding space. */
export const normalizeLine = (line: string) =>
  line
    .replace(/^\s*[-*+]\s+/, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();

export function readAgentsLines(repo: string): string[] {
  const file = agentsPath(repo);
  return existsSync(file) ? readFileSync(file, 'utf8').split(/\r?\n/) : [];
}

/** True if AGENTS.md already contains this line (ignoring list markers and case). */
export function agentsHasLine(repo: string, line: string): boolean {
  const want = normalizeLine(line);
  return readAgentsLines(repo).some((l) => normalizeLine(l) === want);
}

/** Replace AGENTS.md in one step (temp file, then rename), so nobody ever reads a half-written file. */
function writeAtomic(file: string, text: string): void {
  const tmp = `${file}.askright-${process.pid}.tmp`;
  try {
    writeFileSync(tmp, text);
    renameSync(tmp, file);
  } finally {
    rmSync(tmp, { force: true });
  }
}

/**
 * Append `line` as a list item under "## Learned from askright" in AGENTS.md, creating the file or the section.
 * Returns false (and changes nothing) if the line is already there.
 */
export function appendAgentsLine(repo: string, line: string): boolean {
  const file = agentsPath(repo);
  // askright only ever edits the repo's own AGENTS.md. A link could point at CLAUDE.md or a file outside the repo.
  if (existsSync(file) && lstatSync(file).isSymbolicLink()) {
    throw Object.assign(new Error(`${file} is a symbolic link. askright only edits a regular AGENTS.md file; add the line yourself.`), { code: 'EASKRIGHT_SYMLINK' });
  }
  const next = appendLineToText(existsSync(file) ? readFileSync(file, 'utf8') : null, line);
  if (next === null) return false;
  writeAtomic(file, next);
  return true;
}

/** Pure form of appendAgentsLine: the new AGENTS.md text, or null if the line is already there. */
export function appendLineToText(text: string | null, line: string): string | null {
  const want = normalizeLine(line);
  if (text !== null && text.split(/\r?\n/).some((l) => normalizeLine(l) === want)) return null;
  const item = `- ${line.replace(/^\s*[-*+]\s+/, '').trim()}`;
  if (text === null) return `# AGENTS.md\n\n${SECTION}\n\n${item}\n`;
  const lines = text.replace(/\s+$/, '').split(/\r?\n/);
  const start = lines.findIndex((l) => l.trim() === SECTION);
  if (start === -1) {
    lines.push('', SECTION, '', item);
  } else {
    // Insert after the last list item of the section (before the next heading).
    let end = lines.length;
    for (let i = start + 1; i < lines.length; i++) if (/^#{1,6}\s/.test(lines[i]!)) (end = i), (i = lines.length);
    let at = end;
    while (at > start + 1 && lines[at - 1]!.trim() === '') at--;
    lines.splice(at, 0, item);
  }
  return `${lines.join('\n')}\n`;
}
