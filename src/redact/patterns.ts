export const REDACTED = '[REDACTED]';

export interface Detector {
  name: string;
  /** Must have the `g` flag. */
  pattern: RegExp;
  /** Returns the replacement for one match. Returning the match unchanged means "not a secret" and is not counted. */
  replace(match: string, ...groups: (string | undefined)[]): string;
}

const whole = (): string => REDACTED;

/** Replace one capture group (the secret) and keep everything around it. */
const keepAround =
  (before: number, secret: number, after: number) =>
  (match: string, ...groups: (string | undefined)[]): string => {
    const value = groups[secret - 1];
    if (value === undefined || value === REDACTED) return match;
    return `${groups[before - 1] ?? ''}${REDACTED}${groups[after - 1] ?? ''}`;
  };

const SECRET_KEY =
  '(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret|auth)(?:[_-]?(?:key|value))?';

/** Values that look like code rather than a secret: TS types, `new X(...)`, and identifier calls like `inject(Token)`. */
const NOT_A_VALUE =
  '(?!(?:new|string|number|boolean|any|unknown|never|void|null|undefined|object|true|false)\\b)(?![A-Za-z_$][\\w$.]*\\s*\\()';

const KEY_VALUE = new RegExp(
  '(?<![A-Za-z0-9_.-])' +
    `([A-Za-z0-9_.-]*?${SECRET_KEY}(?![A-Za-z0-9_])["']?\\s*(?:=(?![=>])|:(?![:/]))\\s*)` +
    `(?:(")([^"\\n]+)(")|(')([^'\\n]+)(')|${NOT_A_VALUE}([^\\s'"\`,;)}\\]\\[<>]+))`,
  'gi',
);

function entropy(s: string): number {
  const counts = new Map<string, number>();
  for (const c of s) counts.set(c, (counts.get(c) ?? 0) + 1);
  let bits = 0;
  for (const n of counts.values()) {
    const p = n / s.length;
    bits -= p * Math.log2(p);
  }
  return bits;
}

/** Ordered: specific detectors first, generic ones after, high entropy last. */
export const DETECTORS: readonly Detector[] = [
  {
    name: 'private-key',
    pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
    replace: whole,
  },
  { name: 'aws-access-key-id', pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, replace: whole },
  {
    name: 'github-token',
    pattern: /\bgh[pousr]_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{22,}\b/g,
    replace: whole,
  },
  { name: 'npm-token', pattern: /\bnpm_[A-Za-z0-9]{36}\b/g, replace: whole },
  { name: 'slack-token', pattern: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, replace: whole },
  { name: 'anthropic-key', pattern: /\bsk-ant-[A-Za-z0-9_-]{20,}/g, replace: whole },
  { name: 'openai-key', pattern: /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}/g, replace: whole },
  { name: 'google-api-key', pattern: /\bAIza[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-])/g, replace: whole },
  { name: 'stripe-key', pattern: /\b(?:sk|rk|pk)_(?:live|test)_[0-9A-Za-z]{16,}\b/g, replace: whole },
  { name: 'jwt', pattern: /\beyJ[\w-]+\.eyJ[\w-]+\.[\w-]+/g, replace: whole },
  {
    // The token must contain a digit or punctuation, so prose like "Bearer token" is left alone.
    name: 'bearer-token',
    pattern: /\b(Bearer\s+)(?=[A-Za-z0-9._~+/-]*[0-9._~+/=-])([A-Za-z0-9._~+/-]+=*)()/g,
    replace: keepAround(1, 2, 3),
  },
  {
    name: 'url-credentials',
    pattern: /\b([a-z][a-z0-9+.-]*:\/\/[^\s:@/]+:)([^\s@/]+)(@)/gi,
    replace: keepAround(1, 2, 3),
  },
  {
    name: 'key-value',
    pattern: KEY_VALUE,
    replace: (match, prefix, dq1, dqv, dq2, sq1, sqv, sq2, bare) => {
      const value = dqv ?? sqv ?? bare;
      if (value === undefined || value === REDACTED) return match;
      const open = dq1 ?? sq1 ?? '';
      const close = dq2 ?? sq2 ?? '';
      return `${prefix ?? ''}${open}${REDACTED}${close}`;
    },
  },
  {
    name: 'high-entropy',
    pattern: /(?<![A-Za-z0-9+/_=-])[A-Za-z0-9+/_=-]{24,}(?![A-Za-z0-9+/_=-])/g,
    replace: (match) =>
      /[A-Za-z]/.test(match) && /[0-9]/.test(match) && entropy(match) > 4.0 ? REDACTED : match,
  },
];

export const DETECTOR_NAMES: readonly string[] = DETECTORS.map((d) => d.name);
