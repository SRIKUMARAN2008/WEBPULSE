import { Router } from 'express';
import type { Config } from '../config.js';
import type { Db } from '../db/client.js';

const startedAt = Date.now();

export function healthRoutes(db: Db, config: Config): Router {
  const r = Router();

  /** Liveness + DB check; also used to wake a sleeping free-tier host before a demo. */
  r.get('/health', async (_req, res) => {
    await db.query('SELECT 1');
    res.set('Cache-Control', 'no-store').json({
      status: 'ok',
      db: db.kind,
      simulationEnabled: config.SIMULATION_ENABLED,
      uptimeS: Math.round((Date.now() - startedAt) / 1000),
    });
  });

  /**
   * Tiny, uncached endpoint the client times to measure latency when the app is idle.
   * Goes through the simulation middleware like any other request.
   */
  r.get('/probe', (_req, res) => {
    res.set('Cache-Control', 'no-store').json({ t: Date.now() });
  });

  return r;
}
