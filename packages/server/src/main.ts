import { createApp } from './app.js';
import { ConfigError, loadConfig } from './config.js';
import { migrate } from './db/migrations.js';
import { createPgDb } from './db/pg.js';
import { FetchGitHub } from './github.js';
import { SERVER_VERSION } from './version.js';

async function main(): Promise<void> {
  let config;
  try {
    config = loadConfig(process.env, SERVER_VERSION);
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(`askright-server: ${err.message}`);
      process.exit(1);
    }
    throw err;
  }

  const db = createPgDb(config.databaseUrl);
  const applied = await migrate(db);
  if (applied.length) console.log(`askright-server: applied migrations ${applied.join(', ')}`);

  const github = new FetchGitHub({ clientId: config.githubClientId, clientSecret: config.githubClientSecret });
  const { server } = createApp({ config, db, github, version: SERVER_VERSION, log: (line) => console.log(line) });
  server.listen(config.port, config.host, () => {
    console.log(`askright-server ${SERVER_VERSION} listening on ${config.host}:${config.port} for ${config.orgs.join(', ')}`);
  });

  let stopping = false;
  const stop = (signal: string) => {
    if (stopping) return;
    stopping = true;
    console.log(`askright-server: ${signal}, shutting down`);
    const force = setTimeout(() => process.exit(1), 10_000);
    force.unref();
    server.close(() => {
      db.close().then(
        () => process.exit(0),
        () => process.exit(1),
      );
    });
    server.closeIdleConnections();
  };
  process.on('SIGTERM', () => stop('SIGTERM'));
  process.on('SIGINT', () => stop('SIGINT'));
}

main().catch((err: unknown) => {
  console.error(`askright-server: failed to start: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
