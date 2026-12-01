import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createDb } from './db/client.js';
import { migrate } from './db/migrate.js';

const config = loadConfig(process.env);
const db = await createDb({ databaseUrl: config.DATABASE_URL, pgliteDir: config.PGLITE_DIR });
const ran = await migrate(db);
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
