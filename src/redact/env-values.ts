import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const MIN_LENGTH = 8;
const LINE = /^\s*(?:export\s+)?[A-Za-z_][A-Za-z0-9_.-]*\s*=\s*(.*)$/;

function parseValue(raw: string): string {
  const quote = raw[0];
  if (quote === '"' || quote === "'") {
    const end = raw.indexOf(quote, 1);
    return end === -1 ? raw.slice(1) : raw.slice(1, end);
  }
  return raw.replace(/\s+#.*$/, '').trim();
}

/** Literal values of 8+ characters from `.env` and `.env.*` in the repo root. Shorter values (`true`, `3000`) are skipped. */
export function envValues(repo: string): string[] {
  let names: string[];
  try {
    names = readdirSync(repo, { withFileTypes: true })
      .filter((d) => d.isFile() && (d.name === '.env' || d.name.startsWith('.env.')))
      .map((d) => d.name)
      .sort();
  } catch {
    return [];
  }
  const values = new Set<string>();
  for (const name of names) {
    let content: string;
    try {
      content = readFileSync(join(repo, name), 'utf8');
    } catch {
      continue;
    }
    for (const line of content.split(/\r?\n/)) {
      const m = LINE.exec(line);
      if (!m) continue;
      const value = parseValue((m[1] ?? '').trim());
      if (value.length >= MIN_LENGTH) values.add(value);
    }
  }
  return [...values];
}
