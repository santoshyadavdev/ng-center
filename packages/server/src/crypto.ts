import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';
import { SESSION_PREFIX } from 'askright/team';

export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

export const newSessionToken = () => `${SESSION_PREFIX}${randomBytes(32).toString('base64url')}`;

/**
 * AES-256-GCM for the GitHub tokens stored with dashboard sessions.
 * The key is derived from ASKRIGHT_SECRET with HKDF. Format: "v1." + base64url(iv | tag | ciphertext).
 */
export class TokenCipher {
  private readonly key: Buffer;

  constructor(secret: string) {
    this.key = Buffer.from(hkdfSync('sha256', secret, 'askright-server', 'session-github-token', 32));
  }

  encrypt(plain: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return `v1.${Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url')}`;
  }

  /** Throws if the value was not made with this secret or was changed. */
  decrypt(value: string): string {
    if (!value.startsWith('v1.')) throw new Error('Unknown token format');
    const raw = Buffer.from(value.slice(3), 'base64url');
    if (raw.length < 29) throw new Error('Token too short');
    const decipher = createDecipheriv('aes-256-gcm', this.key, raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
  }
}
