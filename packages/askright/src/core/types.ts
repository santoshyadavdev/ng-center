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
   * Not a message. `interrupt`: the developer stopped the agent (Esc, or rejected one of its actions), counted on the
   * prompt being answered. `usage`: tokens one agent response used (`usage` is set). `text` is empty for both.
   */
  signal?: 'interrupt' | 'usage';
  usage?: TokenUsage;
}

/** Tokens used by one or more agent responses, as the agent's logs record them. */
export interface TokenUsage {
  /** Uncached input tokens. */
  input: number;
  output: number;
  cacheWrite: number;
  cacheRead: number;
}

/** Usage for one prompt: the first answer, then everything after the first correction or interruption. */
export interface PromptUsage {
  first: TokenUsage;
  corrections: TokenUsage;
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
  /** Tokens the agent used answering it. Missing when the agent's logs don't record usage. */
  usage?: PromptUsage;
}

/** Unit test runners askright can tell apart. Runners compete only within an ecosystem (JavaScript, Ruby). */
export type TestRunner = 'vitest' | 'jest' | 'mocha' | 'jasmine' | 'rspec' | 'minitest' | 'none';

export interface ProjectProfile {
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
