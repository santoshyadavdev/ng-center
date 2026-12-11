import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../src/config.js';

const good = {
  DATABASE_URL: 'postgres://u:p@db/ngcoach',
  GITHUB_CLIENT_ID: 'id',
  GITHUB_CLIENT_SECRET: 'secret',
  NGCOACH_GITHUB_ORGS: 'Acme, other-org',
  NGCOACH_SECRET: 's'.repeat(32),
};

const problems = (env: Record<string, string>) => {
  try {
    loadConfig(env, '0.2.3');
  } catch (err) {
    expect(err).toBeInstanceOf(ConfigError);
    return (err as ConfigError).problems;
  }
  throw new Error('expected a ConfigError');
};

describe('loadConfig', () => {
  it('applies defaults', () => {
    const c = loadConfig(good, '0.2.3');
    expect(c).toMatchObject({
      orgs: ['acme', 'other-org'],
      allowedOrigins: [],
      storeUploader: true,
      minCliVersion: '0.2.0',
      port: 8080,
      host: '127.0.0.1',
      publicUrl: null,
    });
  });

  it('reads every optional setting', () => {
    const c = loadConfig(
      {
        ...good,
        NGCOACH_PUBLIC_URL: 'https://coach.example.com/',
        NGCOACH_ALLOWED_ORIGINS: 'https://a.example.com, http://localhost:4200',
        NGCOACH_STORE_UPLOADER: 'false',
        NGCOACH_MIN_CLI_VERSION: '0.3.1',
        PORT: '9000',
        HOST: '127.0.0.1',
      },
      '0.2.3',
    );
    expect(c).toMatchObject({
      publicUrl: 'https://coach.example.com',
      allowedOrigins: ['https://a.example.com', 'http://localhost:4200'],
      storeUploader: false,
      minCliVersion: '0.3.1',
      port: 9000,
      host: '127.0.0.1',
    });
  });

  it('accepts ordinary database URLs, with or without a password and query', () => {
    for (const DATABASE_URL of ['postgres://db/ngcoach?sslmode=require', 'postgresql://u:p%23ss@db:5432/ngcoach', 'postgres://u:abc123@db/ngcoach?sslmode=require', 'postgres://u:p@db/ngcoach?application_name=a@b', 'postgres:///ngcoach?host=/var/run/postgresql']) {
      expect(problems({ DATABASE_URL }).join('\n'), DATABASE_URL).not.toMatch(/DATABASE_URL/);
    }
  });

  it('a prerelease server accepts the prerelease CLIs of its own version', () => {
    expect(loadConfig({ ...good }, '0.4.0-rc.1').minCliVersion).toBe('0.4.0-0');
    expect(loadConfig({ ...good }, '0.4.2').minCliVersion).toBe('0.4.0');
  });

  it('lists every missing required setting at once', () => {
    const p = problems({});
    expect(p.join('\n')).toMatch(/DATABASE_URL is required/);
    expect(p.join('\n')).toMatch(/GITHUB_CLIENT_ID is required/);
    expect(p.join('\n')).toMatch(/GITHUB_CLIENT_SECRET is required/);
    expect(p.join('\n')).toMatch(/NGCOACH_GITHUB_ORGS is required/);
    expect(p.join('\n')).toMatch(/NGCOACH_SECRET is required/);
    expect(p).toHaveLength(5);
  });

  it.each([
    [{ DATABASE_URL: 'postgres://u:pa/ss@db/ngcoach' }, /DATABASE_URL is not a valid postgres:\/\/ URL/],
    [{ DATABASE_URL: 'postgres://u:pa#ss@db/ngcoach' }, /Percent-encode/],
    [{ DATABASE_URL: 'postgres://u:pa?ss@db/ngcoach' }, /Percent-encode/],
    [{ DATABASE_URL: 'mysql://u:p@db/ngcoach' }, /DATABASE_URL is not a valid/],
    [{ NGCOACH_SECRET: 'short' }, /at least 32 characters/],
    [{ NGCOACH_GITHUB_ORGS: 'acme,bad org' }, /not a valid GitHub organization/],
    [{ NGCOACH_ALLOWED_ORIGINS: 'https://a.example.com/path' }, /not an exact origin/],
    [{ NGCOACH_ALLOWED_ORIGINS: 'nope' }, /not an exact origin/],
    [{ NGCOACH_STORE_UPLOADER: 'maybe' }, /must be true or false/],
    [{ NGCOACH_MIN_CLI_VERSION: 'one' }, /not a version/],
    [{ PORT: '70000' }, /PORT must be/],
    [{ NGCOACH_PUBLIC_URL: 'ftp://x' }, /not an http\(s\) URL/],
  ])('rejects %o', (bad, message) => {
    const p = problems({ ...good, ...bad });
    expect(p).toHaveLength(1);
    expect(p[0]).toMatch(message);
  });
});
