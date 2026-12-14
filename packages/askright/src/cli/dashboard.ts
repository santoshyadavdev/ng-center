import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { Server } from 'node:http';
import { parseArgs } from 'node:util';
import { statePath } from '../config/paths.js';
import { createDashboardServer } from '../dashboard/server.js';
import { openRepoStore, UsageError, type Env, type Write } from './shared.js';

export const DEFAULT_PORT = 4517;
/** Ports tried after DEFAULT_PORT when it is taken, for example by a dashboard for another repo. */
export const PORT_FALLBACKS = 19;

/**
 * Listen on 127.0.0.1 at the first free port in `ports`. Resolves with the port used;
 * rejects with the last error when every port is taken, or at once on any other error.
 */
export function listenOnFirstFreePort(server: Server, ports: number[]): Promise<number> {
  return new Promise((resolve, reject) => {
    const attempt = (i: number) => {
      const onError = (err: NodeJS.ErrnoException) => {
        server.off('listening', onListening);
        if (err.code === 'EADDRINUSE' && i + 1 < ports.length) attempt(i + 1);
        else reject(err);
      };
      const onListening = () => {
        server.off('error', onError);
        const address = server.address();
        resolve(typeof address === 'object' && address ? address.port : ports[i]!);
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(ports[i], '127.0.0.1');
    };
    attempt(0);
  });
}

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
  // With no --port, a busy default (often a dashboard for another repo) moves on to the next free port.
  // An explicit --port is used as given.
  const ports = values.port === undefined ? Array.from({ length: PORT_FALLBACKS + 1 }, (_, i) => DEFAULT_PORT + i) : [port];
  listenOnFirstFreePort(server, ports).then(
    (actual) => {
      if (values.port === undefined && actual !== DEFAULT_PORT) {
        write(`Port ${DEFAULT_PORT} is in use (maybe a dashboard for another repo), so using ${actual}.\n`);
      }
      const url = `http://127.0.0.1:${actual}/#token=${token}`;
      write(`askright dashboard for ${opened.repo}\n${url}\nThe link holds a key for this run; keep it to yourself. Press Ctrl+C to stop.\n`);
      if (values.open && !values['no-open']) openBrowser(url);
    },
    (err: NodeJS.ErrnoException) => {
      write(
        err.code !== 'EADDRINUSE'
          ? `askright: ${err.message}\n`
          : values.port === undefined
            ? `Ports ${ports[0]}-${ports.at(-1)} are all in use. Try askright dashboard --port <another port>.\n`
            : `Port ${port} is in use. Try askright dashboard --port <another port>, or leave out --port to pick a free one.\n`,
      );
      process.exitCode = 1;
    },
  );
  return 0;
}
