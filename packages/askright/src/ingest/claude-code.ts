import { readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { z } from 'zod';
import { responseUsage, type RawTurn, type TokenUsage } from '../core/index.js';
import type { Adapter, ReadResult } from './adapter.js';
import { cleanText, isNoise } from './clean.js';
import { listFiles } from '../util/fs.js';

const Part = z.object({ type: z.string(), text: z.string().optional() }).passthrough();

const MessageRecord = z.object({
  type: z.enum(['user', 'assistant']),
  sessionId: z.string(),
  timestamp: z.string(),
  cwd: z.string().optional(),
  isSidechain: z.boolean().optional(),
  isMeta: z.boolean().optional(),
  isCompactSummary: z.boolean().optional(),
  message: z.object({
    content: z.union([z.string(), z.array(Part)]),
    id: z.string().optional(),
    model: z.string().optional(),
    usage: z.unknown().optional(),
  }),
});

const Count = z.number().int().nonnegative().catch(0).default(0);
const Usage = z.object({
  input_tokens: Count,
  output_tokens: Count,
  cache_creation_input_tokens: Count,
  cache_read_input_tokens: Count,
  cache_creation: z.object({ ephemeral_5m_input_tokens: Count, ephemeral_1h_input_tokens: Count }).optional().catch(undefined),
  speed: z.string().optional().catch(undefined),
});

/** One response's usage. Writes not split by lifetime are priced as 5-minute writes. */
function usageOf(model: string | undefined, raw: unknown): TokenUsage | null {
  const u = Usage.safeParse(raw);
  if (!u.success) return null;
  const d = u.data;
  const oneHour = Math.min(d.cache_creation?.ephemeral_1h_input_tokens ?? 0, d.cache_creation_input_tokens);
  const counts = { input: d.input_tokens, output: d.output_tokens, cacheWrite5m: d.cache_creation_input_tokens - oneHour, cacheWrite1h: oneHour, cacheRead: d.cache_read_input_tokens };
  if (counts.input + counts.output + counts.cacheWrite5m + counts.cacheWrite1h + counts.cacheRead === 0) return null;
  return responseUsage(model, counts, d.speed === 'fast');
}

/** Claude Code's marker when the developer presses Esc, or rejects an action (`… for tool use`). */
const INTERRUPTED = /^\[Request interrupted by user( for tool use)?\]/;
/** The tool result Claude Code records when the developer rejects an action: an error result opening with this text. */
const REJECTED = /^The user doesn't want to proceed with this tool use\./;

const partText = (p: z.infer<typeof Part>): string => {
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

    const parsed = MessageRecord.safeParse(raw);
    if (!parsed.success) {
      skipped++;
      return;
    }
    const rec = parsed.data;
    if (rec.isSidechain || rec.isMeta || rec.isCompactSummary) return;

    const content = rec.message.content;
    const base = { agent: 'claude-code' as const, sessionId: rec.sessionId, index, timestamp: rec.timestamp, cwd: rec.cwd ?? null };
    if (rec.type === 'assistant' && rec.message.usage !== undefined) {
      const usage = usageOf(rec.message.model, rec.message.usage);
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
