export type AgentId = 'claude-code' | 'copilot' | 'cursor' | 'codex';
/** `pending`: captured by the prompt hook; replaced by a real outcome once the session log is read. */
export type Outcome = 'accepted' | 'retried' | 'abandoned' | 'pending';
export type Severity = 'info' | 'warn';

export interface RawTurn {
  agent: AgentId;
  sessionId: string;
  index: number;
  timestamp: string;
  role: 'user' | 'assistant';
  text: string;
  cwd: string | null;
  /** Source-native turn id (e.g. Cursor bubbleId); used for event identity instead of `index` when set. */
  key?: string;
  /**
   * Not a message: the developer stopped the agent (Esc, or rejected one of its actions). Counted on the prompt
   * being answered; `text` is empty.
   */
  signal?: 'interrupt';
}

export interface PromptEvent {
  id: string;
  agent: AgentId;
  sessionId: string;
  timestamp: string;
  repo: string | null;
  text: string;
  followUps: string[];
  outcome: Outcome;
  /** Times the developer stopped the agent or rejected one of its actions while it answered this prompt. */
  interruptions?: number;
}

export type TestRunner = 'vitest' | 'jest' | 'karma' | 'none';

export interface ProjectProfile {
  /** Semver string; 'unknown' if Angular is a dependency but its version cannot be resolved; null if not Angular. */
  angularVersion: string | null;
  standalone: boolean;
  signals: boolean;
  zoneless: boolean;
  ssr: boolean;
  controlFlow: boolean;
  testRunner: TestRunner;
}

export interface Finding {
  ruleId: string;
  severity: Severity;
  message: string;
  evidence: string;
}

export interface Rule {
  id: string;
  severity: Severity;
  guidance: string;
  check(event: PromptEvent, profile: ProjectProfile): Finding | null;
}
