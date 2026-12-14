import type { PromptUsage, TokenUsage } from './types.js';

/** US dollars per million tokens: input, output, cache read. Anthropic first-party API prices, November 2026. */
interface Price {
  input: number;
  output: number;
  cacheRead: number;
}

/**
 * Longest matching prefix wins, so `claude-opus-4-8` is not priced as `claude-opus-4`. Model ids in logs can carry a
 * date suffix (`claude-haiku-4-5-20251001`); prefixes match those too.
 */
const PRICES: Array<[prefix: string, price: Price]> = [
  ['claude-fable-5-2', { input: 8, output: 40, cacheRead: 0.2 }],
  ['claude-mythos-5-2', { input: 8, output: 40, cacheRead: 0.2 }],
  ['claude-fable-5-1', { input: 10, output: 50, cacheRead: 0.25 }],
  ['claude-mythos-5-1', { input: 10, output: 50, cacheRead: 0.25 }],
  ['claude-fable-5', { input: 10, output: 50, cacheRead: 1 }],
  ['claude-opus-5-5', { input: 4, output: 20, cacheRead: 0.2 }],
  ['claude-opus-5', { input: 5, output: 25, cacheRead: 0.5 }],
  ['claude-opus-4-8', { input: 5, output: 25, cacheRead: 0.5 }],
  ['claude-opus-4-7', { input: 5, output: 25, cacheRead: 0.5 }],
  ['claude-opus-4-6', { input: 5, output: 25, cacheRead: 0.5 }],
  ['claude-opus-4-5', { input: 5, output: 25, cacheRead: 0.5 }],
  ['claude-sonnet-5-5', { input: 2, output: 10, cacheRead: 0.1 }],
  ['claude-sonnet-5', { input: 2, output: 10, cacheRead: 0.2 }],
  ['claude-sonnet-4', { input: 3, output: 15, cacheRead: 0.3 }],
  ['claude-haiku-5-5', { input: 0.1, output: 0.5, cacheRead: 0.01 }],
  ['claude-haiku-4-5', { input: 1, output: 5, cacheRead: 0.1 }],
];

export function priceOf(model: string | undefined): Price | null {
  if (!model) return null;
  let best: [string, Price] | null = null;
  for (const entry of PRICES) {
    if (model.startsWith(entry[0]) && (!best || entry[0].length > best[0].length)) best = entry;
  }
  return best ? best[1] : null;
}

export interface UsageCounts {
  input: number;
  output: number;
  /** Cache writes with a 5-minute lifetime (1.25x the input price). */
  cacheWrite5m: number;
  /** Cache writes with a 1-hour lifetime (2x the input price). */
  cacheWrite1h: number;
  cacheRead: number;
}

/** One response's usage, priced. Fast mode costs twice the standard price. */
export function responseUsage(model: string | undefined, c: UsageCounts, fast = false): TokenUsage {
  const p = priceOf(model);
  const cost = p
    ? ((c.input * p.input + c.output * p.output + c.cacheWrite5m * p.input * 1.25 + c.cacheWrite1h * p.input * 2 + c.cacheRead * p.cacheRead) /
        1_000_000) *
      (fast ? 2 : 1)
    : null;
  return { input: c.input, output: c.output, cacheWrite: c.cacheWrite5m + c.cacheWrite1h, cacheRead: c.cacheRead, costUsd: cost };
}

export const emptyUsage = (): TokenUsage => ({ input: 0, output: 0, cacheWrite: 0, cacheRead: 0, costUsd: 0 });

/** a + b. The cost is unknown (null) if either part's is. */
export function addUsage(a: TokenUsage, b: TokenUsage): TokenUsage {
  return {
    input: a.input + b.input,
    output: a.output + b.output,
    cacheWrite: a.cacheWrite + b.cacheWrite,
    cacheRead: a.cacheRead + b.cacheRead,
    costUsd: a.costUsd === null || b.costUsd === null ? null : a.costUsd + b.costUsd,
  };
}

export const totalTokens = (u: TokenUsage) => u.input + u.output + u.cacheWrite + u.cacheRead;

/** Everything a prompt used: first answer plus corrections. */
export const promptTotal = (u: PromptUsage) => addUsage(u.first, u.corrections);

/** 950, 84k, 1.2M. */
export function formatTokens(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${Math.round(n / 1000)}k`;
  return `${(n / 1_000_000).toFixed(n < 10_000_000 ? 1 : 0)}M`;
}

/** ~$0.41, ~$18, <$0.01: an estimate at API prices. */
export function formatUsd(usd: number): string {
  if (usd > 0 && usd < 0.01) return '<$0.01';
  return `~$${usd < 10 ? usd.toFixed(2) : Math.round(usd).toLocaleString('en-US')}`;
}

/**
 * Plain-text lines about a prompt's usage for reports: what it used, what the corrections used, and, when there is a
 * rewrite, what a clear first prompt would likely have needed (the first answer's usage; the rewrite was never run).
 */
export function usageLines(u: PromptUsage, hasRewrite: boolean): string[] {
  const total = addUsage(u.first, u.corrections);
  const cost = (x: TokenUsage) => (x.costUsd === null || total.costUsd === null ? '' : ` (${formatUsd(x.costUsd)})`);
  const all = totalTokens(total);
  const corr = totalTokens(u.corrections);
  const lines = [`Used ${formatTokens(all)} tokens${cost(total)}${corr ? `, ${formatTokens(corr)}${cost(u.corrections)} on corrections` : ''}`];
  if (hasRewrite) {
    lines.push(
      corr
        ? `With the rewrite: likely ~${formatTokens(totalTokens(u.first))} tokens${cost(u.first)}, saving ~${formatTokens(corr)} (${Math.round((corr / all) * 100)}%)`
        : 'With the rewrite: no measured saving, this prompt needed no corrections',
    );
  }
  return lines;
}
