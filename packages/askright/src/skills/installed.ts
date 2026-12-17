import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

export interface InstalledSkill {
  name: string;
  description: string;
  path: string;
}

/** Where agents look for skills: the repo's own, then the developer's personal and plugin skills. */
export function skillRoots(home: string, repo: string | null): string[] {
  const roots = [
    join(home, '.claude', 'skills'),
    join(home, '.claude', 'plugins', 'cache'),
    join(home, '.codex', 'skills'),
    join(home, '.agents', 'skills'),
    join(home, '.copilot', 'skills'),
  ];
  if (repo) roots.unshift(join(repo, '.claude', 'skills'), join(repo, '.agents', 'skills'), join(repo, '.github', 'skills'));
  return roots;
}

const MAX_DEPTH = 7;

function findSkillFiles(dir: string, out: string[], depth = 0): void {
  if (depth > MAX_DEPTH || !existsSync(dir)) return;
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of names) {
    if (name === 'node_modules' || name === '.git') continue;
    const path = join(dir, name);
    let isDir: boolean;
    try {
      isDir = statSync(path).isDirectory();
    } catch {
      continue;
    }
    if (isDir) findSkillFiles(path, out, depth + 1);
    else if (name === 'SKILL.md') out.push(path);
  }
}

/**
 * A top-level string value from YAML frontmatter: plain or quoted on one line, a plain value continued on
 * indented lines, or a folded (`>`) or literal (`|`) block. Enough YAML for SKILL.md without a YAML parser.
 */
export function field(frontmatter: string, key: string): string | null {
  const lines = frontmatter.split(/\r?\n/);
  const start = lines.findIndex((l) => new RegExp(`^${key}:(?:\\s|$)`).test(l));
  if (start === -1) return null;
  const raw = lines[start]!.slice(key.length + 1).trim();
  // A trailing `# comment` ends a plain value; inside quotes, `#` is text.
  const first = /^['"]/.test(raw) ? raw : raw.replace(/\s+#.*$/, '');
  const rest: string[] = [];
  for (const l of lines.slice(start + 1)) {
    if (l.trim() !== '' && !/^\s/.test(l)) break;
    rest.push(l);
  }
  while (rest.length && rest[rest.length - 1]!.trim() === '') rest.pop();

  let value: string;
  const block = first.match(/^([>|])[+-]?\d?$/);
  if (block) {
    const indent = Math.min(...rest.filter((l) => l.trim()).map((l) => l.match(/^\s*/)![0].length));
    const body = rest.map((l) => l.slice(Number.isFinite(indent) ? indent : 0));
    value = block[1] === '|' ? body.join('\n') : body.join('\n').replace(/([^\n])\n(?=[^\n])/g, '$1 ');
  } else {
    value = [first, ...rest.map((l) => l.trim())].filter(Boolean).join(' ');
    const quoted = value.match(/^(['"])([\s\S]*)\1$/);
    if (quoted) value = quoted[1] === "'" ? quoted[2]!.replace(/''/g, "'") : quoted[2]!.replace(/\\"/g, '"');
  }
  value = value.trim();
  return value === '' ? null : value;
}

/** Parse a SKILL.md's `name` and `description`. The folder name stands in for a missing name. */
export function parseSkill(path: string, text: string): InstalledSkill {
  const frontmatter = text.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? '';
  return {
    name: field(frontmatter, 'name') ?? basename(dirname(path)),
    description: field(frontmatter, 'description') ?? '',
    path,
  };
}

/** Every skill installed for this repo and developer, one per name (the repo's own win). */
export function findInstalledSkills(home: string, repo: string | null): InstalledSkill[] {
  const files: string[] = [];
  for (const root of skillRoots(home, repo)) findSkillFiles(root, files);
  const byName = new Map<string, InstalledSkill>();
  for (const file of files) {
    let text: string;
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    const skill = parseSkill(file, text);
    if (!byName.has(skill.name)) byName.set(skill.name, skill);
  }
  return [...byName.values()];
}
