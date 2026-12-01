import type { Config } from './config.js';
import { createDb, createPostgresDb, type Db } from './db/client.js';
import { migrate } from './db/migrate.js';

async function runMigrations(config: Config, db: Db): Promise<string[]> {
  // Schema changes go over a direct connection: a transaction-mode pooler (Neon's -pooler host)
  // does not keep session state between statements.
  if (config.DATABASE_URL && config.DATABASE_URL_UNPOOLED) {
    const direct = createPostgresDb(config.DATABASE_URL_UNPOOLED, { max: 1 });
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
async function migrateWithRetry(config: Config, db: Db, attempts = 5): Promise<string[]> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await runMigrations(config, db);
    } catch (err) {
      if (db.kind !== 'postgres' || attempt >= attempts) throw err;
      const waitMs = 1000 * 2 ** (attempt - 1);
      const reason = err instanceof Error ? err.message : String(err);
      console.warn(`migrations: attempt ${attempt} failed (${reason}); retrying in ${waitMs} ms`);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }
}

/** Opens the database and brings its schema up to date. Shared by the server and serverless entry. */
export async function openDatabase(config: Config, poolMax?: number): Promise<Db> {
  const db = await createDb({
    databaseUrl: config.DATABASE_URL,
    pgliteDir: config.PGLITE_DIR,
    poolMax,
  });
  const ran = await migrateWithRetry(config, db);
  if (ran.length > 0) console.log(`migrations applied: ${ran.join(', ')}`);
  return db;
}
