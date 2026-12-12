import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { z } from 'zod';
import type { RawTurn } from '../core/index.js';
import type { Adapter, ReadResult } from './adapter.js';
import { cleanText, isNoise } from './clean.js';
import { listFiles } from '../util/fs.js';

/**
 * Codex CLI / Codex desktop rollout logs: `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`
 * (and `~/.codex/archived_sessions/`). Each line is `{ timestamp, type, payload }`.
 * Prompts and replies are `response_item` lines whose payload is a `message` with role `user` or `assistant`.
 * The same prompts also appear as `event_msg` lines; only `response_item` is read, so nothing is counted twice.
 */
const Line = z.object({ timestamp: z.string().optional(), type: z.string(), payload: z.unknown() });
const SessionMeta = z
  .object({ id: z.string().optional(), cwd: z.string().optional(), source: z.unknown().optional() })
  .passthrough();
const TurnContext = z.object({ cwd: z.string().optional() }).passthrough();
const Message = z.object({
  type: z.literal('message'),
  role: z.string(),
  content: z.array(z.object({ type: z.string(), text: z.string().optional() }).passthrough()),
  internal_chat_message_metadata_passthrough: z
    .object({ content_item_kinds: z.array(z.string()).optional() })
    .passthrough()
    .optional(),
});

/** A whole message that is one injected block, e.g. `<environment_context>…</environment_context>` or `<user_instructions>`. */
const INJECTED_BLOCK = /^<([\w-]+)\b[^>]*>[\s\S]*<\/\1>$/;
/** Prompts sent with attached or pasted files put the user's own words under this heading. */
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
  let t = decodeCharRefs(text).trim();
  const request = MY_REQUEST.exec(t);
  if (request) t = t.slice(request.index + request[0].length).trim();
  else if (/^# (Files (mentioned|pasted) by the user|Context from my IDE setup):/.test(t)) return null;
  if (INJECTED_BLOCK.test(t) || /^# AGENTS\.md instructions\b/.test(t)) return null;
  return t;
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
      const parsed = Line.safeParse(raw);
      if (!parsed.success) {
        skipped++;
        return;
      }
      const { type, payload, timestamp } = parsed.data;

      if (type === 'session_meta') {
        const meta = SessionMeta.safeParse(payload);
        if (!meta.success) {
          skipped++;
          return;
        }
        if (isSubagentSource(meta.data.source)) {
          subagent = true;
          return;
        }
        sessionId = meta.data.id ?? sessionId;
        cwd = meta.data.cwd ?? cwd;
        return;
      }
      if (type === 'turn_context') {
        const ctx = TurnContext.safeParse(payload);
        if (ctx.success && ctx.data.cwd) cwd = ctx.data.cwd;
        return;
      }
      if (type !== 'response_item' || (payload as { type?: unknown } | null)?.type !== 'message') return;

      const msg = Message.safeParse(payload);
      if (!msg.success) {
        skipped++;
        return;
      }
      const { role, content } = msg.data;
      if (role !== 'user' && role !== 'assistant') return;
      if (!timestamp) {
        skipped++;
        return;
      }

      if (role === 'assistant') {
        const text = cleanText(content.filter((p) => p.type === 'output_text' && p.text).map((p) => p.text).join('\n'));
        turns.push({ agent: 'codex', sessionId, index, timestamp, role, text, cwd });
        return;
      }

      // Newer logs label each content item; anything other than the user's typed text is injected context.
      const kinds = msg.data.internal_chat_message_metadata_passthrough?.content_item_kinds;
      const parts = content.filter((p, i) => p.type === 'input_text' && p.text && (kinds?.[i] === undefined || kinds[i] === 'user.text'));
      const words = parts.map((p) => codexPromptText(p.text!)).filter((t): t is string => t !== null && t !== '');
      if (words.length === 0) return;
      const text = cleanText(words.join('\n'));
      if (isNoise(text)) return;
      turns.push({ agent: 'codex', sessionId, index, timestamp, role, text, cwd });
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
