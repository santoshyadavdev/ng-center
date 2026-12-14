import { createServer, type Server } from 'node:http';
import { afterEach, expect, test } from 'vitest';
import { listenOnFirstFreePort } from '../../src/cli/dashboard.js';

const open: Server[] = [];

afterEach(async () => {
  await Promise.all(open.splice(0).map((s) => new Promise((r) => s.close(r))));
});

/** A server holding some free port, and that port. */
async function occupy(): Promise<number> {
  const s = createServer();
  open.push(s);
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  const address = s.address();
  return typeof address === 'object' && address ? address.port : 0;
}

test('uses the first port when it is free', async () => {
  const s = createServer();
  open.push(s);
  await expect(listenOnFirstFreePort(s, [0])).resolves.toBeGreaterThan(0);
});

test('moves on to the next port when one is taken', async () => {
  const busy = await occupy();
  const s = createServer();
  open.push(s);
  const port = await listenOnFirstFreePort(s, [busy, 0]);
  expect(port).not.toBe(busy);
  expect(s.listening).toBe(true);
});

test('rejects with EADDRINUSE when every port is taken', async () => {
  const a = await occupy();
  const b = await occupy();
  const s = createServer();
  open.push(s);
  await expect(listenOnFirstFreePort(s, [a, b])).rejects.toMatchObject({ code: 'EADDRINUSE' });
  expect(s.listening).toBe(false);
});
