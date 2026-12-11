import { describe, expect, it } from 'vitest';
import { TtlCache } from '../src/cache.js';
import { newSessionToken, sha256, TokenCipher } from '../src/crypto.js';

describe('TokenCipher', () => {
  it('round-trips and uses a fresh IV each time', () => {
    const c = new TokenCipher('a'.repeat(32));
    const a = c.encrypt('gho_secret');
    const b = c.encrypt('gho_secret');
    expect(a).not.toBe(b);
    expect(a).not.toContain('gho_secret');
    expect(c.decrypt(a)).toBe('gho_secret');
    expect(c.decrypt(b)).toBe('gho_secret');
  });

  it('refuses another secret and tampered values', () => {
    const a = new TokenCipher('a'.repeat(32)).encrypt('gho_secret');
    expect(() => new TokenCipher('b'.repeat(32)).decrypt(a)).toThrow();
    const raw = Buffer.from(a.slice(3), 'base64url');
    raw[raw.length - 1]! ^= 1;
    expect(() => new TokenCipher('a'.repeat(32)).decrypt(`v1.${raw.toString('base64url')}`)).toThrow();
    expect(() => new TokenCipher('a'.repeat(32)).decrypt('v2.abc')).toThrow();
  });
});

describe('session tokens', () => {
  it('are ngs_ plus 32 random bytes', () => {
    const t = newSessionToken();
    expect(t).toMatch(/^ngs_[A-Za-z0-9_-]{43}$/);
    expect(newSessionToken()).not.toBe(t);
    expect(sha256(t)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('TtlCache', () => {
  it('expires entries and evicts the oldest', async () => {
    let t = 0;
    const c = new TtlCache<number>(100, () => t, 2);
    c.set('a', 1);
    t = 99;
    expect(c.get('a')).toBe(1);
    t = 100;
    expect(c.get('a')).toBeUndefined();
    c.set('a', 1);
    c.set('b', 2);
    c.set('c', 3);
    expect(c.get('a')).toBeUndefined();
    let calls = 0;
    expect(await c.getOrSet('d', async () => ++calls)).toBe(1);
    expect(await c.getOrSet('d', async () => ++calls)).toBe(1);
    await expect(c.getOrSet('e', async () => Promise.reject(new Error('x')))).rejects.toThrow();
    expect(c.get('e')).toBeUndefined();
  });
});
