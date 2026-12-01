/**
 * Vercel Function entry. The built web app is served by Vercel's CDN; this function handles
 * /api/*. scripts/build-vercel.mjs bundles it into .vercel/output.
 *
 * Instances are reused between requests (Fluid compute), so the database pool, migrations and the
 * in-memory simulation sessions are set up once per instance, not once per request.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApp } from './app.js';
import { openDatabase } from './bootstrap.js';
import { loadConfig } from './config.js';

type Handler = (req: IncomingMessage, res: ServerResponse) => void;

let ready: Promise<Handler> | undefined;

async function init(): Promise<Handler> {
  // A destroyed socket becomes Vercel's own HTTP 500, so signal simulated drops instead
  // (overridable with SIM_DROP_MODE).
  const config = loadConfig({ SIM_DROP_MODE: 'signal', ...process.env });
  if (!config.DATABASE_URL) {
    throw new Error('DATABASE_URL is required on Vercel (there is no persistent disk for PGlite)');
  }
  // One instance serves many concurrent requests, but Neon's pooler does the real pooling.
  const db = await openDatabase(config, 5);
  return createApp({ config: { ...config, WEB_DIST: undefined }, db }) as unknown as Handler;
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  ready ??= init().catch((err: unknown) => {
    ready = undefined; // let the next request retry instead of failing forever
    throw err;
  });
  let app: Handler;
  try {
    app = await ready;
  } catch (err) {
    console.error('startup failed:', err instanceof Error ? err.message : err);
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Retry-After', '2');
    res.end(JSON.stringify({ error: 'server is starting, try again' }));
    return;
  }
  app(req, res);
}
