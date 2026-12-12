import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { statePath } from '../config/paths.js';
import { createDashboardServer } from '../dashboard/server.js';
import { openRepoStore, UsageError, type Env, type Write } from './shared.js';

export const DEFAULT_PORT = 4517;

function openBrowser(url: string): void {
  const [cmd, args] =
    process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
  try {
    spawn(cmd, args, { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
  } catch {
    // The URL is printed anyway.
  }
}

/** `askright dashboard`: serve the local dashboard for this repo on 127.0.0.1 until stopped with Ctrl+C. */
export function cmdDashboard(args: string[], write: Write, env: Env, cwd: string): number {
  const { values } = parseArgs({
    args,
    options: { repo: { type: 'string' }, port: { type: 'string' }, open: { type: 'boolean', default: true }, 'no-open': { type: 'boolean', default: false } },
  });
  const port = values.port === undefined ? DEFAULT_PORT : Number(values.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new UsageError(`Invalid --port "${values.port}".`);
  const opened = openRepoStore(values.repo, cwd, write);
  if (!opened) return 1;
  opened.store.close();

  const staticDir = fileURLToPath(new URL('../ui', import.meta.url));
  const { server, token } = createDashboardServer({ repo: opened.repo, statePath: statePath(env), staticDir });
  server.on('error', (err: NodeJS.ErrnoException) => {
    write(err.code === 'EADDRINUSE' ? `Port ${port} is in use. Try askright dashboard --port <another port>.\n` : `askright: ${err.message}\n`);
    process.exitCode = 1;
  });
  server.listen(port, '127.0.0.1', () => {
    const address = server.address();
    const actual = typeof address === 'object' && address ? address.port : port;
    const url = `http://127.0.0.1:${actual}/#token=${token}`;
    write(`askright dashboard for ${opened.repo}\n${url}\nThe link holds a key for this run; keep it to yourself. Press Ctrl+C to stop.\n`);
    if (values.open && !values['no-open']) openBrowser(url);
  });
  return 0;
}
