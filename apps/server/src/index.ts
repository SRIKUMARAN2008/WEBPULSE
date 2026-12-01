import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { openDatabase } from './bootstrap.js';

const config = loadConfig(process.env);
const db = await openDatabase(config);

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
