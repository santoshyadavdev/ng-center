import { readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import * as v from 'valibot';
import { totalTokens, type RawTurn, type TokenUsage } from '../core/index.js';
import type { Adapter, ReadResult } from './adapter.js';
import { cleanText, isNoise } from './clean.js';
import { listFiles } from '../util/fs.js';

const Part = v.looseObject({ type: v.string(), text: v.optional(v.string()) });

const MessageRecord = v.object({
  type: v.picklist(['user', 'assistant']),
  sessionId: v.string(),
  timestamp: v.string(),
  cwd: v.optional(v.string()),
  isSidechain: v.optional(v.boolean()),
  isMeta: v.optional(v.boolean()),
  isCompactSummary: v.optional(v.boolean()),
  message: v.object({
    content: v.union([v.string(), v.array(Part)]),
    id: v.optional(v.string()),
    usage: v.optional(v.unknown()),
  }),
});

/** A token count; missing or not a whole number of 0 or more reads as 0. */
const Count = v.fallback(v.optional(v.pipe(v.number(), v.integer(), v.minValue(0)), 0), 0);
const Usage = v.object({
  input_tokens: Count,
  output_tokens: Count,
  cache_creation_input_tokens: Count,
  cache_read_input_tokens: Count,
});

/** One response's token counts; null when the record has none. */
function usageOf(raw: unknown): TokenUsage | null {
  const u = v.safeParse(Usage, raw);
  if (!u.success) return null;
  const d = u.output;
  const usage = { input: d.input_tokens, output: d.output_tokens, cacheWrite: d.cache_creation_input_tokens, cacheRead: d.cache_read_input_tokens };
  return totalTokens(usage) > 0 ? usage : null;
}

/** Claude Code's marker when the developer presses Esc, or rejects an action (`… for tool use`). */
const INTERRUPTED = /^\[Request interrupted by user( for tool use)?\]/;
/** The tool result Claude Code records when the developer rejects an action: an error result opening with this text. */
const REJECTED = /^The user doesn't want to proceed with this tool use\./;

const partText = (p: v.InferOutput<typeof Part>): string => {
  const c = (p as { content?: unknown }).content;
  if (typeof c === 'string') return c;
  return Array.isArray(c) ? c.map((x) => (typeof x?.text === 'string' ? x.text : '')).join(' ') : '';
};

export function readClaudeCode(source: string): ReadResult {
  const turns: RawTurn[] = [];
  let skipped = 0;
  // A rejection is followed by an "interrupted … for tool use" marker: together they are one stop.
  let lastWasRejection = false;
  // Claude Code writes one record per content block of a response, each repeating the response's usage. Count it
  // once, at the response's first record, with the numbers from its last record.
  const usageTurns = new Map<string, RawTurn>();
  const lines = readFileSync(source, 'utf8').split('\n');

  lines.forEach((line, index) => {
    if (line.trim() === '') return;
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      skipped++;
      return;
    }
    const type = (raw as { type?: unknown } | null)?.type;
    if (type !== 'user' && type !== 'assistant') return;

    const parsed = v.safeParse(MessageRecord, raw);
    if (!parsed.success) {
      skipped++;
      return;
    }
    const rec = parsed.output;
    if (rec.isSidechain || rec.isMeta || rec.isCompactSummary) return;

    const content = rec.message.content;
    const base = { agent: 'claude-code' as const, sessionId: rec.sessionId, index, timestamp: rec.timestamp, cwd: rec.cwd ?? null };
    if (rec.type === 'assistant' && rec.message.usage !== undefined) {
      const usage = usageOf(rec.message.usage);
      const key = rec.message.id ? `${rec.sessionId}\u0000${rec.message.id}` : null;
      const seen = key ? usageTurns.get(key) : undefined;
      if (seen) {
        if (usage) seen.usage = usage;
      } else if (usage) {
        const turn: RawTurn = { ...base, role: 'assistant', text: '', signal: 'usage', usage };
        turns.push(turn);
        if (key) usageTurns.set(key, turn);
      }
    }
    if (rec.type === 'user' && Array.isArray(content) && content.some((p) => p.type === 'tool_result')) {
      // Only Claude Code's own rejection counts: an error result in its native wording. A successful result that
      // merely quotes the text (a grep or a file read) is not a stop.
      const rejected = content.some(
        (p) => p.type === 'tool_result' && (p as { is_error?: unknown }).is_error === true && REJECTED.test(partText(p).trimStart()),
      );
      if (rejected) turns.push({ ...base, role: 'user', text: '', signal: 'interrupt' });
      lastWasRejection = rejected;
      return;
    }

    const text = cleanText(
      typeof content === 'string'
        ? content
        : content.filter((p) => p.type === 'text' && p.text).map((p) => p.text).join('\n'),
    );
    const interrupted = rec.type === 'user' && INTERRUPTED.exec(text);
    if (interrupted) {
      if (!(interrupted[1] && lastWasRejection)) turns.push({ ...base, role: 'user', text: '', signal: 'interrupt' });
      lastWasRejection = false;
      return;
    }
    lastWasRejection = false;
    if (rec.type === 'user' && isNoise(text)) return;

    turns.push({
      agent: 'claude-code',
      sessionId: rec.sessionId,
      index,
      timestamp: rec.timestamp,
      role: rec.type,
      text,
      cwd: rec.cwd ?? null,
    });
  });

  return { turns, skipped };
}

export const claudeCode: Adapter = {
  id: 'claude-code',
  discover: (home) => {
    const root = join(home, '.claude', 'projects');
    return listFiles(root, (n) => n.endsWith('.jsonl')).filter((f) => !relative(root, f).split(sep).includes('subagents'));
  },
  read: readClaudeCode,
};
