import { readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import * as v from 'valibot';
import type { RawTurn } from '../core/index.js';
import type { Adapter, ReadResult } from './adapter.js';
import { cleanText, isNoise } from './clean.js';
import { listFiles } from '../util/fs.js';
import { notArray } from '../util/schema.js';

const Envelope = v.object({ type: v.string(), timestamp: v.string(), data: v.unknown() });
const SessionStart = notArray(
  v.object({
    sessionId: v.optional(v.string()),
    context: v.optional(notArray(v.looseObject({ cwd: v.optional(v.string()) }))),
  }),
);
const UserMessage = v.object({ content: v.string(), source: v.optional(v.string()) });
const AssistantMessage = notArray(v.object({ content: v.optional(v.string(), '') }));

export function readCopilot(source: string): ReadResult {
  let sessionId = basename(dirname(source));
  let cwd: string | null = null;
  let resumeCwd: string | null = null;
  const pending: Array<Omit<RawTurn, 'sessionId' | 'cwd'>> = [];
  let skipped = 0;

  readFileSync(source, 'utf8')
    .split('\n')
    .forEach((line, index) => {
      if (line.trim() === '') return;
      let raw: unknown;
      try {
        raw = JSON.parse(line);
      } catch {
        skipped++;
        return;
      }
      const env = v.safeParse(Envelope, raw);
      if (!env.success) {
        skipped++;
        return;
      }
      const { type, timestamp, data } = env.output;

      if (type === 'session.start') {
        const s = v.safeParse(SessionStart, data);
        if (!s.success) {
          skipped++;
          return;
        }
        sessionId = s.output.sessionId ?? sessionId;
        cwd = s.output.context?.cwd ?? cwd;
      } else if (type === 'session.resume') {
        const r = v.safeParse(SessionStart, data);
        if (!r.success) {
          skipped++;
          return;
        }
        resumeCwd ??= r.output.context?.cwd ?? null;
      } else if (type === 'user.message') {
        const m = v.safeParse(UserMessage, data);
        if (!m.success) {
          skipped++;
          return;
        }
        if (m.output.source !== undefined && m.output.source !== 'user') return;
        const text = cleanText(m.output.content);
        if (isNoise(text)) return;
        pending.push({ agent: 'copilot', index, timestamp, role: 'user', text });
      } else if (type === 'abort') {
        // Only a stop the developer made (Esc) counts.
        if ((data as { reason?: unknown } | null)?.reason === 'user_initiated') {
          pending.push({ agent: 'copilot', index, timestamp, role: 'user', text: '', signal: 'interrupt' });
        }
      } else if (type === 'assistant.message') {
        const m = v.safeParse(AssistantMessage, data);
        if (!m.success) {
          skipped++;
          return;
        }
        pending.push({ agent: 'copilot', index, timestamp, role: 'assistant', text: cleanText(m.output.content) });
      }
    });

  const sessionCwd = cwd ?? resumeCwd;
  return { turns: pending.map((t) => ({ ...t, sessionId, cwd: sessionCwd })), skipped };
}

export const copilot: Adapter = {
  id: 'copilot',
  discover: (home) => listFiles(join(home, '.copilot', 'session-state'), (n) => n === 'events.jsonl'),
  read: readCopilot,
};
