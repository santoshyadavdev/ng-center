import { EMPTY_PROFILE } from '../../src/context/index.js';
import type { ProjectProfile, PromptEvent } from '../../src/core/index.js';

export const VITEST: ProjectProfile = { testRunner: 'vitest' };
export const RSPEC: ProjectProfile = { testRunner: 'rspec' };
export const EMPTY = EMPTY_PROFILE;

export function event(text: string, followUps: string[] = []): PromptEvent {
  return {
    id: 'e1',
    agent: 'claude-code',
    sessionId: 's1',
    timestamp: '2026-10-03T08:00:00.000Z',
    repo: '/work/app',
    text,
    followUps,
    outcome: followUps.length ? 'retried' : 'accepted',
  };
}
