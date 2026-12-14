import { HttpErrorResponse } from '@angular/common/http';
import { ApiError, ApiPrompt, ApiTokenUsage, Digest, Mode } from '../api.types';

export const EXPIRED_MESSAGE = 'This page needs the link `askright dashboard` prints, which changes on every run. Run `askright dashboard` again and open its link.';
/** Team mode 401 (the shell also drops the session and shows sign-in). */
export const TEAM_SESSION_MESSAGE = 'Your session has ended. Sign in again.';
/** Team mode 403 without a server message. */
export const TEAM_FORBIDDEN_MESSAGE =
  'You do not have access to this repo. You need read access to it on GitHub and membership in the GitHub organization this server allows.';

/** Resource errors may wrap the HttpErrorResponse in `cause`. */
function unwrap(err: unknown): unknown {
  if (err instanceof HttpErrorResponse) return err;
  if (err instanceof Error && err.cause !== undefined) return unwrap(err.cause);
  return err;
}

export function isExpired(err: unknown): boolean {
  const e = unwrap(err);
  return e instanceof HttpErrorResponse && (e.status === 401 || e.status === 403);
}

export function describeError(err: unknown, mode: Mode = 'local'): string {
  const e = unwrap(err);
  if (e instanceof HttpErrorResponse) {
    const body = e.error as Partial<ApiError> | null;
    const serverMessage = body && typeof body.error === 'string' && body.error ? body.error : null;
    if (mode === 'team') {
      if (e.status === 401) return TEAM_SESSION_MESSAGE;
      if (e.status === 403) return serverMessage ?? TEAM_FORBIDDEN_MESSAGE;
      if (e.status === 0) return 'Could not reach the team server. Check your connection and try again.';
    } else {
      if (e.status === 401 || e.status === 403) return EXPIRED_MESSAGE;
      if (e.status === 0) return 'Could not reach the askright server. Is `askright dashboard` still running?';
    }
    if (serverMessage) return serverMessage;
    return `The request failed (HTTP ${e.status}).`;
  }
  return 'Something went wrong while loading this view.';
}

/** Splits a message on `code` spans so templates can render them as <code>. */
export function codeParts(text: string): Array<{ code: boolean; text: string }> {
  return text.split('`').map((part, i) => ({ code: i % 2 === 1, text: part }));
}

export function formatScore(score: number): string {
  return Number.isInteger(score) ? String(score) : score.toFixed(1);
}

/** 950, 84k, 1.2M. */
export function formatTokens(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${Math.round(n / 1000)}k`;
  return `${(n / 1_000_000).toFixed(n < 10_000_000 ? 1 : 0)}M`;
}

/** ~$0.41, ~$18, <$0.01. Always an estimate at API prices, so always "~". */
export function formatUsd(usd: number): string {
  if (usd > 0 && usd < 0.01) return '<$0.01';
  return `~$${usd < 10 ? usd.toFixed(2) : Math.round(usd).toLocaleString()}`;
}

export const tokensOf = (u: ApiTokenUsage) => u.input + u.output + u.cacheWrite + u.cacheRead;

export function formatDate(iso: string | null): string {
  if (!iso) return 'never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export function formatDay(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  // Score buckets start at UTC midnight: format in UTC so every timezone shows the bucket's own date.
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

export const AGENT_LABELS: Record<ApiPrompt['agent'], string> = {
  'claude-code': 'Claude Code',
  copilot: 'Copilot',
  cursor: 'Grok Build',
  codex: 'Codex',
};

export function agentLabel(agent: string): string {
  return (AGENT_LABELS as Record<string, string>)[agent] ?? agent;
}

export const TREND_TEXT: Record<Digest['trend'], string> = {
  better: 'Better: your prompts needed less improvement than the previous period.',
  worse: 'Worse: your prompts needed more improvement than the previous period.',
  same: 'About the same as the previous period.',
  'no-data': 'Not enough data to compare with the previous period yet.',
};

/** Team mode notes on History and Search. */
export const TEAM_SHARED_NOTE = 'Only prompts from developers in sharing mode appear here.';
export const TEAM_DELETE_NOTE = 'Developers delete their prompts locally with `askright delete`. Deletions sync to this server.';
