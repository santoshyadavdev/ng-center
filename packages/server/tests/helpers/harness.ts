import type { AddressInfo } from 'node:net';
import { createApp } from '../../src/app.js';
import { loadConfig, type Config } from '../../src/config.js';
import type { Db } from '../../src/db/db.js';
import { FakeGitHub } from './fake-github.js';

export const ORIGIN = 'https://team.example.com';
export const SECRET = 'x'.repeat(40);

export function testConfig(overrides: Partial<Config> = {}): Config {
  return {
    ...loadConfig(
      {
        DATABASE_URL: 'postgres://unused',
        GITHUB_CLIENT_ID: 'client-id',
        GITHUB_CLIENT_SECRET: 'client-secret',
        ASKRIGHT_GITHUB_ORGS: 'acme',
        ASKRIGHT_ALLOWED_ORIGINS: ORIGIN,
        ASKRIGHT_SECRET: SECRET,
      },
      '0.2.0',
    ),
    ...overrides,
  };
}

export interface Reply<T = any> {
  status: number;
  body: T;
  headers: Headers;
}

/** Start the app on a random port. Every JSON reply is kept in `replies` for leak checks. */
export async function startApp(db: Db, opts: { config?: Partial<Config>; now?: () => Date; github?: FakeGitHub } = {}) {
  const github = opts.github ?? new FakeGitHub();
  const config = testConfig(opts.config);
  const { server } = createApp({ config, db, github, version: '0.2.0', now: opts.now });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const replies: Array<{ method: string; path: string; text: string }> = [];

  async function request<T = any>(
    method: string,
    path: string,
    o: { token?: string; body?: unknown; headers?: Record<string, string>; raw?: string } = {},
  ): Promise<Reply<T>> {
    const headers: Record<string, string> = { ...o.headers };
    if (o.token) headers.authorization = `Bearer ${o.token}`;
    if (o.body !== undefined || o.raw !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(base + path, { method, headers, body: o.raw ?? (o.body === undefined ? undefined : JSON.stringify(o.body)) });
    const text = await res.text();
    replies.push({ method, path, text });
    return { status: res.status, body: text ? JSON.parse(text) : undefined, headers: res.headers };
  }

  return {
    github,
    config,
    replies,
    request,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/** A minimal valid sync body. */
export function syncBody(over: Record<string, unknown> = {}) {
  return { repo: 'acme/web', developerId: 'dev-aaaa-0001', mode: 'share', days: [], prompts: [], deletedPromptIds: [], candidates: [], ...over };
}

export function prompt(id: string, over: Record<string, unknown> = {}) {
  return {
    id,
    timestamp: '2026-12-08T10:00:00.000Z',
    agent: 'claude-code',
    text: `prompt ${id}`,
    followUps: [],
    outcome: 'accepted',
    score: 0,
    findings: [],
    ...over,
  };
}

export function day(d: string, over: Record<string, unknown> = {}) {
  return { day: d, prompts: 1, scoreSum: 0, toImprove: 0, findings: {}, agents: { 'claude-code': 1 }, ...over };
}

export const CLI = { 'x-askright-version': '0.2.0' };
