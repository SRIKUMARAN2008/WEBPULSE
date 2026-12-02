import { existsSync } from 'node:fs';
import path from 'node:path';
import { SIM_FAULT_HEADER } from '@webpulse/core';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import type { Config } from './config.js';
import type { Db } from './db/client.js';
import { requireWorkspace } from './middleware/auth.js';
import { errorHandler, notFound } from './middleware/errors.js';
import { simulation } from './middleware/simulation.js';
import { entityRoutes } from './routes/entities.js';
import { healthRoutes } from './routes/health.js';
import { mediaRoutes } from './routes/media.js';
import { searchRoutes } from './routes/search.js';
import { simRoutes } from './routes/sim.js';
import { syncRoutes } from './routes/sync.js';
import { workspaceRoutes } from './routes/workspaces.js';
import { SimSessionStore } from './sim/sessions.js';

export interface AppDeps {
  config: Config;
  db: Db;
  sims?: SimSessionStore;
}

function requestLog(req: Request, res: Response, next: NextFunction): void {
  const start = performance.now();
  res.on('finish', () => {
    // Path only: never query strings, bodies or headers (which may hold tokens).
    const ms = (performance.now() - start).toFixed(0);
    console.log(`${req.method} ${req.baseUrl}${req.path} ${res.statusCode} ${ms}ms`);
  });
  next();
}

export function createApp({ config, db, sims = new SimSessionStore(db) }: AppDeps) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.TRUST_PROXY);

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          // Media variants and blob previews are rendered as images by the SPA.
          'img-src': ["'self'", 'data:', 'blob:'],
        },
      },
    }),
  );
  app.use(
    cors({
      origin: (origin, cb) => cb(null, !origin || config.CORS_ORIGINS.includes(origin)),
      allowedHeaders: [
        'Authorization',
        'Content-Type',
        'Content-Encoding',
        'Idempotency-Key',
        'X-WebPulse-Sim',
      ],
      exposedHeaders: [
        'X-WebPulse-Simulated',
        // Cross-origin clients must read it to treat a signalled drop as a network error.
        SIM_FAULT_HEADER,
        'X-WebPulse-Replayed',
        'X-WebPulse-Media-Bytes',
        'X-WebPulse-Media-Quality',
      ],
      maxAge: 600,
    }),
  );
  if (config.LOG_REQUESTS) app.use(requestLog);

  // Gzip/deflate bodies (Content-Encoding) are inflated here before the size limit applies.
  app.use(express.json({ limit: '512kb' }));

  const writeLimiter = rateLimit({
    windowMs: 60_000,
    limit: config.RATE_LIMIT_PER_MIN,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skip: (req) => req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS',
    handler: (_req, res) => {
      res.status(429).json({ error: 'too many requests, slow down' });
    },
  });

  const api = express.Router();
  // Control routes first: they are exempt from fault injection so Reset always works.
  // Rate-limited like other writes: creating sessions writes rows on a public deployment.
  api.use('/sim', writeLimiter, simRoutes(sims, config));
  if (config.SIMULATION_ENABLED) {
    api.use(simulation(sims, config.SIM_HANG_MS, config.SIM_DROP_MODE));
  }

  api.use(healthRoutes(db, config));
  api.use('/media', mediaRoutes());
  api.use('/workspaces', writeLimiter, workspaceRoutes(db));

  const auth = requireWorkspace(db);
  api.use('/tasks', writeLimiter, auth, entityRoutes(db, 'task'));
  api.use('/notes', writeLimiter, auth, entityRoutes(db, 'note'));
  api.use('/sync', writeLimiter, auth, syncRoutes(db));
  api.use('/search', auth, searchRoutes(db));
  api.use(notFound);

  app.use('/api', api);

  if (config.WEB_DIST && existsSync(config.WEB_DIST)) {
    const dist = path.resolve(config.WEB_DIST);
    app.use(
      express.static(dist, {
        index: false,
        maxAge: '1h',
        setHeaders(res, file) {
          // The service worker and shell must always revalidate, or users get stuck on old versions.
          const name = path.basename(file);
          if (name === 'sw.js' || name === 'index.html' || name.endsWith('.webmanifest')) {
            res.setHeader('Cache-Control', 'no-cache');
          } else if (file.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      }),
    );
    // Client-side routes fall back to the SPA shell; the service worker must never be cached.
    app.get(/^\/(?!api\/).*/, (_req, res) => {
      res.set('Cache-Control', 'no-cache').sendFile(path.join(dist, 'index.html'));
    });
  }

  app.use(errorHandler);
  return app;
}
