import type { PromptUsage, TokenUsage } from './types.js';

/**
 * Token counts only, as the agents' own logs record them. No dollar figures: prices differ by model, provider and
 * plan (most developers pay a subscription), and a hardcoded price table would go stale and leave other agents'
 * models unpriced.
 */

export const emptyUsage = (): TokenUsage => ({ input: 0, output: 0, cacheWrite: 0, cacheRead: 0 });

export function addUsage(a: TokenUsage, b: TokenUsage): TokenUsage {
  return {
    input: a.input + b.input,
    output: a.output + b.output,
    cacheWrite: a.cacheWrite + b.cacheWrite,
    cacheRead: a.cacheRead + b.cacheRead,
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

/**
 * Plain-text lines about a prompt's usage for reports: what it used, what the corrections used, and, when there is a
 * rewrite, what a clear first prompt would likely have needed (the first answer's usage; the rewrite was never run).
 * `corrected`: the prompt had follow-up corrections, even if none of them recorded tokens.
 */
export function usageLines(u: PromptUsage, hasRewrite: boolean, corrected = false): string[] {
  const all = totalTokens(promptTotal(u));
  const corr = totalTokens(u.corrections);
  const lines = [`Used ${formatTokens(all)} tokens${corr ? `, ${formatTokens(corr)} on corrections` : ''}`];
  if (hasRewrite) {
    lines.push(
      corr
        ? `With the rewrite: likely ~${formatTokens(totalTokens(u.first))} tokens, saving ~${formatTokens(corr)} (${Math.round((corr / all) * 100)}%)`
        : corrected
          ? 'With the rewrite: no measured saving, no tokens were recorded for its corrections'
          : 'With the rewrite: no measured saving, this prompt needed no corrections',
    );
  }
  return lines;
}
