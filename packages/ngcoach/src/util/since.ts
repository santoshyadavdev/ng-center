/** Parse `--since` / `?since=`: an ISO date (2026-10-01...), or a duration back from `now` such as `24h` or `7d`. */
export function parseSince(value: string, now: Date): string {
  const rel = /^(\d+)([hd])$/.exec(value);
  if (rel) {
    const ms = Number(rel[1]) * (rel[2] === 'h' ? 3_600_000 : 86_400_000);
    const since = new Date(now.getTime() - ms);
    if (Number.isNaN(since.getTime())) throw new RangeError(`Invalid since "${value}": too far back.`);
    return since.toISOString();
  }
  const date = new Date(value);
  if (/^\d{4}-\d{2}-\d{2}/.test(value) && !Number.isNaN(date.getTime())) return date.toISOString();
  throw new RangeError(`Invalid since "${value}". Use an ISO date (2026-10-01), hours (24h) or days (7d).`);
}

/** Start of the period before [from, now), the same length, as ISO. RangeError when it falls outside JavaScript dates. */
export function previousFrom(from: Date, now: Date): string {
  const prev = new Date(from.getTime() - (now.getTime() - from.getTime()));
  if (Number.isNaN(prev.getTime())) throw new RangeError('Invalid since: the period before it is too far back.');
  return prev.toISOString();
}
