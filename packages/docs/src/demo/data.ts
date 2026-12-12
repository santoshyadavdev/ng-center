// Sample data for the /demo dashboard. Rule ids, messages and guidance match the real rules in
// packages/askright/src/rules, so the demo shows what askright would actually say.

export type Severity = 'warn' | 'info';
export type Outcome = 'accepted' | 'retried' | 'abandoned';

export interface DemoFinding {
  ruleId: string;
  severity: Severity;
  message: string;
  guidance: string;
}

export interface DemoPrompt {
  shortId: string;
  agent: string;
  date: string;
  outcome: Outcome;
  score: number;
  text: string;
  findings: DemoFinding[];
  followUps: string[];
}

export const REPO = 'acme/storefront';

export const GUIDANCE = {
  'gen/no-target': 'Name the file, component or symbol to change (e.g. `src/app/cart/cart.ts` or `CartService`).',
  'gen/repeated-correction':
    'When you correct the agent twice, the first prompt was missing context. Put that context up front next time.',
  'gen/no-acceptance': 'Add a success criterion: "should …", "tests must pass", "done when …".',
  'gen/vague-request': 'Say what to change, where, and how you will know it worked. Short prompts force the agent to guess.',
  'ng/control-flow':
    'This project supports built-in control flow. Ask for `@if`, `@for (…; track …)` and `@switch` instead of structural directives.',
  'ng/signal-io': 'Ask for signal-based `input()`, `output()` and `model()` instead of decorators.',
  'ng/test-runner': 'Ask for tests in the runner this project uses, so the agent does not install a second one.',
  'ng/forms-kind': 'Say which forms API you want: reactive (FormGroup), template-driven (ngModel) or signal forms.',
} as const;

const f = (ruleId: keyof typeof GUIDANCE, severity: Severity, message: string): DemoFinding => ({
  ruleId,
  severity,
  message,
  guidance: GUIDANCE[ruleId],
});

export const PROMPTS: DemoPrompt[] = [
  {
    shortId: '3fa9c2e1',
    agent: 'Claude Code',
    date: 'Dec 12, 2026, 3:42 PM',
    outcome: 'retried',
    score: 6,
    text: "fix the cart, it's broken again",
    findings: [
      f('gen/no-target', 'warn', '"fix" request without a file or symbol to target.'),
      f('gen/repeated-correction', 'warn', 'You corrected the agent several times after this prompt.'),
    ],
    followUps: ['no, the cart total, not the item count', 'still wrong: it double counts the discount'],
  },
  {
    shortId: '0d9e44b2',
    agent: 'Claude Code',
    date: 'Dec 12, 2026, 11:08 AM',
    outcome: 'accepted',
    score: 0,
    text: 'In src/app/cart/cart.service.ts, make addItem merge quantities for the same SKU. Done when cart.service.spec.ts passes.',
    findings: [],
    followUps: [],
  },
  {
    shortId: '81bd04a7',
    agent: 'Grok Build',
    date: 'Dec 11, 2026, 5:20 PM',
    outcome: 'accepted',
    score: 3,
    text: 'add a product filter component with *ngIf for the empty state',
    findings: [
      f('ng/control-flow', 'warn', 'Asked for *ngIf, but Angular 20 has built-in control flow (@if/@for/@switch).'),
      f('gen/no-acceptance', 'info', 'No acceptance criteria; the agent cannot tell when it is done.'),
    ],
    followUps: [],
  },
  {
    shortId: 'c27e5f10',
    agent: 'Copilot CLI',
    date: 'Dec 10, 2026, 9:31 AM',
    outcome: 'abandoned',
    score: 4,
    text: 'write jasmine tests for the checkout service',
    findings: [f('ng/test-runner', 'warn', 'Mentioned jasmine, but this project tests with vitest.')],
    followUps: ['use vitest, not jasmine'],
  },
];

export const OVERVIEW = {
  prompts: 412,
  toImprove: 27,
  averageScore: 1.4,
  deleted: 3,
  lastPrompt: 'Dec 12, 2026, 3:42 PM',
  byAgent: [
    { label: 'Claude Code', count: 251 },
    { label: 'Copilot CLI', count: 112 },
    { label: 'Grok Build', count: 49 },
  ],
};

/** 30 days of average scores, Nov 13 to Dec 12; null = no prompts that day. */
export const SCORES: Array<{ day: string; prompts: number; score: number | null }> = [
  2.6, 2.8, 2.3, 2.7, 2.2, null, 2.4, 2.1, 2.3, 1.9, 2.0, 1.8, null, 1.9, 1.7, 1.8, 1.6, 1.7, 1.5, null, 1.6, 1.4, 1.5, 1.3,
  1.4, 1.2, 1.3, 1.1, 0.9, 1.2,
].map((score, i) => {
  const d = new Date(Date.UTC(2026, 10, 13 + i));
  const day = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  return { day, prompts: score === null ? 0 : 8 + ((i * 7) % 11), score };
});

export const MISTAKES = [
  { ruleId: 'gen/no-target', severity: 'warn', count: 31, example: "fix the cart, it's broken again" },
  { ruleId: 'ng/control-flow', severity: 'warn', count: 18, example: 'add a product filter component with *ngIf for the empty state' },
  { ruleId: 'gen/no-acceptance', severity: 'info', count: 12, example: 'refactor the checkout form' },
  { ruleId: 'ng/signal-io', severity: 'warn', count: 7, example: 'add an @Input for the product id' },
  { ruleId: 'ng/test-runner', severity: 'warn', count: 4, example: 'write jasmine tests for the checkout service' },
].map((m) => ({ ...m, guidance: GUIDANCE[m.ruleId as keyof typeof GUIDANCE], pct: Math.round((m.count / 31) * 100) }));

export const DIGEST = {
  from: 'Dec 11, 2026, 6:00 PM',
  to: 'Dec 12, 2026, 6:00 PM',
  trend: 'better' as const,
  prompts: 14,
  averageScore: 0.9,
  previous: { prompts: 11, averageScore: 1.6 },
  topMistakes: MISTAKES.slice(0, 3).map((m, i) => ({ ruleId: m.ruleId, count: [3, 2, 1][i], guidance: m.guidance })),
  hints: [
    { text: 'Your cart prompts land on the first try when they name CartService. Do that every time.', date: 'Dec 12, 2026' },
    { text: 'Ending with "done when the spec passes" halved your retries this week.', date: 'Dec 11, 2026' },
  ],
  pendingSuggestions: 3,
};

export const REVIEW = {
  date: 'Dec 12, 2026, 9:15 AM',
  summary:
    'Prompts that named a file and a finish line landed on the first try. Most corrections this week came from cart and checkout prompts that said "fix" without saying where.',
  hints: ['Name the service or component before the verb: "In CartService, fix …".', 'Say which test proves it is done.'],
};

export const SUGGESTIONS = {
  pending: [
    {
      line: 'Use built-in control flow (@if, @for, @switch), never *ngIf or *ngFor.',
      reason: 'ng/control-flow showed up in 18 prompts in the last 30 days.',
      source: 'your review on Dec 12, 2026',
    },
    {
      line: 'Tests use Vitest (ng test). Do not add Karma or Jasmine.',
      reason: 'Four test requests named Jasmine, and one agent installed it.',
      source: 'your review on Dec 11, 2026',
    },
    {
      line: 'Components are standalone and use signal input() and output().',
      reason: 'ng/signal-io appeared 7 times; the agent added @Input decorators each time.',
      source: 'your review on Dec 9, 2026',
    },
  ],
  decided: [
    { line: 'Use inject() instead of constructor parameters.', status: 'approved' },
    { line: 'Always run the full e2e suite after changes.', status: 'rejected' },
  ],
};

export const REPOS = [
  { repo: 'acme/storefront', current: true, initialized: true, prompts: 412, averageScore: 1.4 },
  { repo: 'acme/admin-portal', current: false, initialized: true, prompts: 188, averageScore: 2.3 },
  { repo: 'acme/marketing-site', current: false, initialized: true, prompts: 57, averageScore: 0.8 },
  { repo: 'acme/design-tokens', current: false, initialized: false, prompts: 0, averageScore: 0 },
];

export const NAV = [
  { path: '', label: 'Overview', icon: 'M3 3h7v9H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 16h7v5H3z' },
  { path: 'history', label: 'History', icon: 'M12 8v4l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0' },
  { path: 'scores', label: 'Score over time', icon: 'M3 3v18h18M7 15l4-4 3 3 5-6' },
  {
    path: 'mistakes',
    label: 'Recurring mistakes',
    icon: 'M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z',
  },
  {
    path: 'repos',
    label: 'Repos',
    icon: 'M6 3v12M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM18 9a9 9 0 0 1-9 9',
  },
  { path: 'search', label: 'Search', icon: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14ZM20 20l-3.5-3.5' },
  { path: 'digest', label: 'Digest', icon: 'M4 4h16v16H4zM4 9h16M9 20V9' },
  {
    path: 'suggestions',
    label: 'Suggestions',
    icon: 'M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2Z',
  },
];

/** Splits text on `code` spans, like the dashboard's codeParts(). */
export function codeParts(text: string) {
  return text.split('`').map((part, i) => ({ code: i % 2 === 1, text: part }));
}
