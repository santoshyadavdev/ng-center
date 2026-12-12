import type { Adapter } from './adapter.js';
import { claudeCode } from './claude-code.js';
import { codex } from './codex.js';
import { copilot } from './copilot.js';
import { cursor } from './cursor.js';

export type { Adapter, ReadResult } from './adapter.js';
export { buildEvents, isCorrection, type SameRepo } from './events.js';

export const ADAPTERS: Adapter[] = [claudeCode, copilot, cursor, codex];
