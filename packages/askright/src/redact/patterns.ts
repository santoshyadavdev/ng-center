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

/** Words that make a key look secret. `auth` alone is not one (`Auth: ...` headings, `auth: AuthService`); `authToken` still matches via `token`. */
export const SECRET_WORD =
  'password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret';

const SECRET_KEY = `(?:${SECRET_WORD})(?:[_-]?(?:key|value))?`;

/** Values that look like code rather than a secret: TS types, keywords, `new X(...)`, and identifier calls like `inject(Token)`. */
const NOT_A_VALUE =
  '(?!(?:new|await|this|typeof|function|async|string|number|boolean|any|unknown|never|void|null|undefined|object|true|false)\\b)(?![A-Za-z_$][\\w$.]*\\s*\\()';

// Groups: 1 prefix (key + separator), 2-4 double-quoted, 5-7 single-quoted,
// 8 unquoted after `=` (up to whitespace), 9 unquoted after `:` (stops at punctuation).
const KEY_VALUE = new RegExp(
  '(?<![A-Za-z0-9_.-])' +
    `([A-Za-z0-9_.-]*?${SECRET_KEY}(?![A-Za-z0-9_])["']?\\s*(?:=(?![=>])|:(?![:/]))\\s*)` +
    `(?:(")([^"\\n]+)(")|(')([^'\\n]+)(')` +
    `|(?<==\\s*)${NOT_A_VALUE}(\\S+)` +
    `|(?<=:\\s*)${NOT_A_VALUE}([^\\s'"\`,;)}\\]\\[<>]+))`,
  'gi',
);

/** Shannon entropy in bits per character. */
export function entropy(s: string): number {
  const counts = new Map<string, number>();
  for (const c of s) counts.set(c, (counts.get(c) ?? 0) + 1);
  let bits = 0;
  for (const n of counts.values()) {
    const p = n / s.length;
    bits -= p * Math.log2(p);
  }
  return bits;
}

/** The high-entropy check: 24+ characters, letters and digits, more than 4 bits per character. */
export function isHighEntropy(s: string): boolean {
  return s.length >= 24 && /[A-Za-z]/.test(s) && /[0-9]/.test(s) && entropy(s) > 4.0;
}

/** An unquoted value after `:` must look like a secret, so prose like `password: reset` is left alone. */
const looksSecret = (v: string): boolean => /[^A-Za-z]/.test(v) || v.length >= 16 || isHighEntropy(v);

/** Ordered: specific detectors first, generic ones after, high entropy last. */
export const DETECTORS: readonly Detector[] = [
  {
    name: 'private-key',
    pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----(?:(?!-----BEGIN )[\s\S])*?-----END [A-Z ]*PRIVATE KEY-----/g,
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
  { name: 'jwt', pattern: /(?<![\w-])eyJ[\w-]+\.eyJ[\w-]+\.[\w-]+/g, replace: whole },
  {
    // The token must contain a digit or punctuation, so prose like "Bearer token" is left alone.
    name: 'bearer-token',
    pattern: /\b(Bearer\s+)(?=[A-Za-z0-9._~+/-]*[0-9._~+/=-])([A-Za-z0-9._~+/-]+=*)()/g,
    replace: keepAround(1, 2, 3),
  },
  {
    // Same rule as bearer: 8+ base64 characters with a digit or `+/=`, so "Basic configuration" is left alone.
    name: 'basic-auth',
    pattern: /\b(Basic\s+)(?=[A-Za-z0-9+/]*[0-9+/=])([A-Za-z0-9+/]{8,}={0,2})()/g,
    replace: keepAround(1, 2, 3),
  },
  {
    // The username may be empty (`redis://:password@host`).
    name: 'url-credentials',
    pattern: /(?<![a-z0-9+.-])([a-z][a-z0-9+.-]*:\/\/[^\s:@/]*:)([^\s@/]+)(@)/gi,
    replace: keepAround(1, 2, 3),
  },
  {
    name: 'key-value',
    pattern: KEY_VALUE,
    replace: (match, prefix, dq1, dqv, dq2, sq1, sqv, sq2, bareEq, bareColon) => {
      if (bareColon !== undefined && !looksSecret(bareColon)) return match;
      const value = dqv ?? sqv ?? bareEq ?? bareColon;
      if (value === undefined || value.includes(REDACTED)) return match;
      const open = dq1 ?? sq1 ?? '';
      const close = dq2 ?? sq2 ?? '';
      return `${prefix ?? ''}${open}${REDACTED}${close}`;
    },
  },
  {
    name: 'high-entropy',
    pattern: /(?<![A-Za-z0-9+/_=-])[A-Za-z0-9+/_=-]{24,}(?![A-Za-z0-9+/_=-])/g,
    replace: (match) => (isHighEntropy(match) ? REDACTED : match),
  },
];

export const DETECTOR_NAMES: readonly string[] = DETECTORS.map((d) => d.name);
