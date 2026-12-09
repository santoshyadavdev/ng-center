import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SECRET_WORD, isHighEntropy } from './patterns.js';

const MIN_LENGTH = 8;
const LINE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*=\s*(.*)$/;
/** Committed placeholder files, not real secrets. */
const SKIPPED = new Set(['.env.example', '.env.sample', '.env.template']);
const SECRET_NAME = new RegExp(`(?:${SECRET_WORD})|_(?:KEY|TOKEN|SECRET|PASSWORD|PASS|PWD)$`, 'i');

function parseValue(raw: string): string {
  const quote = raw[0];
  if (quote === '"' || quote === "'") {
    const end = raw.indexOf(quote, 1);
    return end === -1 ? raw.slice(1) : raw.slice(1, end);
  }
  return raw.replace(/\s+#.*$/, '').trim();
}

/**
 * Literal values of 8+ characters from `.env` and `.env.*` in the repo root, kept only when the key looks secret
 * (`DB_PASSWORD`, `*_KEY`, `*_TOKEN`, ...) or the value is high entropy, so `NODE_ENV=development` is not kept.
 * `.env.example`, `.env.sample` and `.env.template` are skipped. URL credentials are left to the url-credentials detector.
 */
export function envValues(repo: string): string[] {
  let names: string[];
  try {
    names = readdirSync(repo, { withFileTypes: true })
      .filter((d) => d.isFile() && (d.name === '.env' || d.name.startsWith('.env.')) && !SKIPPED.has(d.name.toLowerCase()))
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
      const value = parseValue((m[2] ?? '').trim());
      if (value.length < MIN_LENGTH) continue;
      if (SECRET_NAME.test(m[1] ?? '') || isHighEntropy(value)) values.add(value);
    }
  }
  return [...values];
}
