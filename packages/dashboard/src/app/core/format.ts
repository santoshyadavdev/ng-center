import { HttpErrorResponse } from '@angular/common/http';
import { ApiError, ApiPrompt, Digest } from '../api.types';

export const EXPIRED_MESSAGE = 'This page needs the link `ngcoach dashboard` prints, which changes on every run. Run `ngcoach dashboard` again and open its link.';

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

export function describeError(err: unknown): string {
  const e = unwrap(err);
  if (e instanceof HttpErrorResponse) {
    if (e.status === 401 || e.status === 403) return EXPIRED_MESSAGE;
    if (e.status === 0) return 'Could not reach the ngcoach server. Is `ngcoach dashboard` still running?';
    const body = e.error as Partial<ApiError> | null;
    if (body && typeof body.error === 'string' && body.error) return body.error;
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
  cursor: 'Cursor',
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
