import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createDb, createPostgresDb } from './db/client.js';
import { migrate } from './db/migrate.js';

const config = loadConfig(process.env);
const db = await createDb({ databaseUrl: config.DATABASE_URL, pgliteDir: config.PGLITE_DIR });

async function runMigrations(): Promise<string[]> {
  // Schema changes go over a direct connection: a transaction-mode pooler (Neon's -pooler host)
  // does not keep session state between statements.
  if (config.DATABASE_URL && config.DATABASE_URL_UNPOOLED) {
    const direct = createPostgresDb(config.DATABASE_URL_UNPOOLED);
    try {
      return await migrate(direct);
    } finally {
      await direct.close();
    }
  }
  return migrate(db);
}

/**
 * A hosted database can be briefly unreachable at boot (cold start, network blip). Retrying is
 * safe: each migration runs in its own transaction and applied ones are skipped.
 */
async function migrateWithRetry(attempts = 5): Promise<string[]> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await runMigrations();
    } catch (err) {
      if (db.kind !== 'postgres' || attempt >= attempts) throw err;
      const waitMs = 1000 * 2 ** (attempt - 1);
      const reason = err instanceof Error ? err.message : String(err);
      console.warn(`migrations: attempt ${attempt} failed (${reason}); retrying in ${waitMs} ms`);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }
}

const ran = await migrateWithRetry();
if (ran.length > 0) console.log(`migrations applied: ${ran.join(', ')}`);

const app = createApp({ config, db });
const server = app.listen(config.PORT, () => {
  console.log(
    `WebPulse API on http://localhost:${config.PORT} (db: ${db.kind}, simulation: ${
      config.SIMULATION_ENABLED ? 'on' : 'off'
    })`,
  );
});

let stopping = false;
async function shutdown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  console.log(`${signal} received, shutting down`);
  server.close();
  server.closeAllConnections();
  await db.close();
  process.exit(0);
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
