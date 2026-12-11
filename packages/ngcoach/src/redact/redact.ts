import type { PromptEvent } from '../core/index.js';
import { DETECTORS, REDACTED } from './patterns.js';

export interface RedactOptions {
  /** Literal secrets (e.g. from `envValues(repo)`), replaced where they appear as a whole token. */
  envValues?: string[];
}

export interface RedactResult {
  text: string;
  count: number;
}

function redactLiterals(text: string, literals: string[]): RedactResult {
  let count = 0;
  const sorted = [...new Set(literals)]
    .filter((v) => v.length >= 8 && !v.includes(REDACTED))
    .sort((a, b) => b.length - a.length);
  for (const value of sorted) {
    // Only at token boundaries, so `development` does not touch `developmentMode`.
    const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(`(?<![A-Za-z0-9_])${escaped}(?![A-Za-z0-9_])`, 'g');
    text = text.replace(pattern, () => {
      count++;
      return REDACTED;
    });
  }
  return { text, count };
}

/**
 * Replaces secrets with `[REDACTED]`. Known `.env` values run first (exact literals at token boundaries),
 * then the detectors in order: specific token formats, then generic key/value, then high entropy.
 */
export function redact(text: string, opts: RedactOptions = {}): RedactResult {
  let { text: out, count } = redactLiterals(text, opts.envValues ?? []);
  for (const detector of DETECTORS) {
    out = out.replace(detector.pattern, (match: string, ...rest: unknown[]) => {
      // `rest` is the capture groups followed by offset, input (and groups object if named groups exist).
      const offsetAt = rest.findIndex((r) => typeof r === 'number');
      const groups = rest.slice(0, offsetAt) as (string | undefined)[];
      const replaced = detector.replace(match, ...groups);
      if (replaced !== match) count++;
      return replaced;
    });
  }
  return { text: out, count };
}

/** Returns a copy of the event with `text` and `followUps` redacted. */
export function redactEvent(e: PromptEvent, opts: RedactOptions = {}): PromptEvent {
  return {
    ...e,
    text: redact(e.text, opts).text,
    followUps: e.followUps.map((f) => redact(f, opts).text),
  };
}
