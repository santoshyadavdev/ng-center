import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import * as v from 'valibot';
import { totalTokens, type RawTurn } from '../core/index.js';
import type { Adapter, ReadResult } from './adapter.js';
import { cleanText, isNoise } from './clean.js';
import { listFiles } from '../util/fs.js';
import { notArray } from '../util/schema.js';

/**
 * Codex CLI / Codex desktop rollout logs: `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`
 * (and `~/.codex/archived_sessions/`). Each line is `{ timestamp, type, payload }`.
 * Prompts and replies are `response_item` lines whose payload is a `message` with role `user` or `assistant`.
 * The same prompts also appear as `event_msg` lines; only `response_item` is read, so nothing is counted twice.
 */
const Line = v.object({ timestamp: v.optional(v.string()), type: v.string(), payload: v.unknown() });
const SessionMeta = notArray(v.looseObject({ id: v.optional(v.string()), cwd: v.optional(v.string()), source: v.optional(v.unknown()) }));
const TurnContext = v.looseObject({ cwd: v.optional(v.string()) });
/** A token count; missing or not a whole number of 0 or more reads as 0. */
const Count = v.fallback(v.optional(v.pipe(v.number(), v.integer(), v.minValue(0)), 0), 0);
const TokenCount = v.object({
  info: v.fallback(
    v.nullish(
      v.object({
        last_token_usage: v.optional(v.object({ input_tokens: Count, cached_input_tokens: Count, cache_write_input_tokens: Count, output_tokens: Count })),
        total_token_usage: v.fallback(v.optional(v.object({ total_tokens: v.number() })), undefined),
      }),
    ),
    null,
  ),
});
const Message = v.object({
  type: v.literal('message'),
  role: v.string(),
  content: v.array(v.looseObject({ type: v.string(), text: v.optional(v.string()) })),
  internal_chat_message_metadata_passthrough: v.optional(v.looseObject({ content_item_kinds: v.optional(v.array(v.string())) })),
});

/**
 * A whole message that is one block Codex injects. Only these known envelope names count, so a prompt the
 * user wrote as markup (`<app-root></app-root>`) is still imported.
 * `send_user_message_question_reply` wraps an answer to Codex's own question, like a tool result in Claude Code.
 */
const INJECTED_BLOCK = /^<(environment_context|user_instructions|send_user_message_question_reply)\b[^>]*>[\s\S]*<\/\1>$/;
/** Wrappers Codex puts around a prompt sent with attached or pasted files, or with IDE context. */
const WRAPPER = /^# (Files (mentioned|pasted) by the user|Context from my IDE setup):/;
/** Inside a wrapper, the user's own words follow this heading. */
const MY_REQUEST = /^## My request(?: for Codex)?:[ \t]*\n/m;
/** Codex's rich editor stores some characters as numeric HTML references (`&#x20;`). */
const CHAR_REF = /&#(x[0-9a-f]+|\d+);/gi;
/** Rollout file names end in the session id: `rollout-2026-11-18T21-42-17-<uuid>.jsonl`. */
const FILE_ID = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i;

function decodeCharRefs(text: string): string {
  return text.replace(CHAR_REF, (ref, code: string) => {
    const n = code[0] === 'x' || code[0] === 'X' ? parseInt(code.slice(1), 16) : parseInt(code, 10);
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ref;
  });
}

/** The user's own words in a Codex user message, or null for injected context. */
export function codexPromptText(text: string): string | null {
  const t = decodeCharRefs(text).trim();
  if (INJECTED_BLOCK.test(t) || /^# AGENTS\.md instructions\b/.test(t)) return null;
  if (!WRAPPER.test(t)) return t;
  // Only a wrapped message is cut down to its request; a wrapper with no request is all injected context.
  const request = MY_REQUEST.exec(t);
  return request ? t.slice(request.index + request[0].length).trim() : null;
}

/** Sessions Codex starts for its own sub-agents (review, compaction helpers) are not the developer's prompts. */
function isSubagentSource(source: unknown): boolean {
  return typeof source === 'object' && source !== null && 'subagent' in source;
}

export function readCodex(source: string): ReadResult {
  let sessionId = FILE_ID.exec(basename(source))?.[1] ?? basename(source, '.jsonl');
  let cwd: string | null = null;
  const turns: RawTurn[] = [];
  let skipped = 0;
  let subagent = false;
  let runningTotal: number | null = null;

  readFileSync(source, 'utf8')
    .split('\n')
    .forEach((line, index) => {
      if (subagent || line.trim() === '') return;
      let raw: unknown;
      try {
        raw = JSON.parse(line);
      } catch {
        skipped++;
        return;
      }
      const parsed = v.safeParse(Line, raw);
      if (!parsed.success) {
        skipped++;
        return;
      }
      const { type, payload, timestamp } = parsed.output;

      if (type === 'session_meta') {
        const meta = v.safeParse(SessionMeta, payload);
        if (!meta.success) {
          skipped++;
          return;
        }
        if (isSubagentSource(meta.output.source)) {
          subagent = true;
          return;
        }
        sessionId = meta.output.id ?? sessionId;
        cwd = meta.output.cwd ?? cwd;
        return;
      }
      if (type === 'turn_context') {
        const ctx = v.safeParse(TurnContext, payload);
        if (ctx.success && ctx.output.cwd) cwd = ctx.output.cwd;
        return;
      }
      const kind = (payload as { type?: unknown } | null)?.type;
      // Tokens of the response just finished. OpenAI's input count includes cached tokens; split them out.
      // Codex repeats the last snapshot on rate-limit updates: the session's running total then hasn't moved, so skip it.
      if (type === 'event_msg' && kind === 'token_count') {
        const counted = v.safeParse(TokenCount, payload);
        const info = counted.success ? counted.output.info : undefined;
        const last = info?.last_token_usage;
        const total = info?.total_token_usage?.total_tokens;
        if (total !== undefined) {
          if (total === runningTotal) return;
          runningTotal = total;
        }
        const ms = timestamp ? Date.parse(timestamp) : NaN;
        if (last && !Number.isNaN(ms)) {
          const cacheRead = Math.min(last.cached_input_tokens, last.input_tokens);
          const usage = { input: last.input_tokens - cacheRead, output: last.output_tokens, cacheWrite: last.cache_write_input_tokens, cacheRead };
          if (totalTokens(usage) > 0) {
            turns.push({ agent: 'codex', sessionId, index, timestamp: new Date(ms).toISOString(), role: 'assistant', text: '', cwd, signal: 'usage', usage });
          }
        }
        return;
      }
      // The developer stopped the turn (Esc / Ctrl+C). Other abort reasons are not the developer's doing.
      if (type === 'event_msg' && kind === 'turn_aborted') {
        const ms = timestamp ? Date.parse(timestamp) : NaN;
        if ((payload as { reason?: unknown }).reason === 'interrupted' && !Number.isNaN(ms)) {
          turns.push({ agent: 'codex', sessionId, index, timestamp: new Date(ms).toISOString(), role: 'user', text: '', cwd, signal: 'interrupt' });
        }
        return;
      }
      if (type !== 'response_item' || kind !== 'message') return;

      const msg = v.safeParse(Message, payload);
      if (!msg.success) {
        skipped++;
        return;
      }
      const { role, content } = msg.output;
      if (role !== 'user' && role !== 'assistant') return;
      // Stored timestamps are compared as strings and turned into days for team summaries, so they must be real ISO dates.
      const ms = timestamp ? Date.parse(timestamp) : NaN;
      if (Number.isNaN(ms)) {
        skipped++;
        return;
      }
      const iso = new Date(ms).toISOString();

      if (role === 'assistant') {
        const text = cleanText(content.filter((p) => p.type === 'output_text' && p.text).map((p) => p.text).join('\n'));
        turns.push({ agent: 'codex', sessionId, index, timestamp: iso, role, text, cwd });
        return;
      }

      // Newer logs label each content item; anything other than the user's typed text is injected context.
      const kinds = msg.output.internal_chat_message_metadata_passthrough?.content_item_kinds;
      const parts = content.filter((p, i) => p.type === 'input_text' && p.text && (kinds?.[i] === undefined || kinds[i] === 'user.text'));
      const words = parts.map((p) => codexPromptText(p.text!)).filter((t): t is string => t !== null && t !== '');
      if (words.length === 0) return;
      const text = cleanText(words.join('\n'));
      if (isNoise(text)) return;
      turns.push({ agent: 'codex', sessionId, index, timestamp: iso, role, text, cwd });
    });

  if (subagent) return { turns: [], skipped };
  return { turns: turns.map((t) => ({ ...t, sessionId })), skipped };
}

export const codex: Adapter = {
  id: 'codex',
  discover: (home) =>
    ['sessions', 'archived_sessions'].flatMap((dir) =>
      listFiles(join(home, '.codex', dir), (n) => n.startsWith('rollout-') && n.endsWith('.jsonl')),
    ),
  read: readCodex,
};
