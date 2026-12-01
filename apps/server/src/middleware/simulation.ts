import type { NextFunction, Request, Response } from 'express';
import { SIM_FAULT_HEADER } from '@webpulse/core';
import type { SimSession, SimSessionStore } from '../sim/sessions.js';

export const SIM_HEADER = 'x-webpulse-sim';

/**
 * Real fault injection for requests carrying an X-WebPulse-Sim session header:
 * added latency with jitter, HTTP 503s, hangs past the client timeout, and destroyed sockets.
 * Every request draws the same number of random values, so a seeded scenario is repeatable.
 * Mounted after /api/sim, so the control routes (and Reset) always work.
 */
export function simulation(
  store: SimSessionStore,
  hangMs: number,
  dropMode: 'socket' | 'signal' = 'socket',
) {
  /** Drops the connection, or on serverless hosts signals a drop (see SIM_FAULT_HEADER). */
  const drop = (req: Request, res: Response) => {
    if (dropMode === 'socket') {
      req.socket.destroy();
      return;
    }
    if (res.writableEnded || res.destroyed) return;
    res
      .status(502)
      .set(SIM_FAULT_HEADER, 'disconnect')
      .set('Cache-Control', 'no-store')
      .json({ error: 'simulated dropped connection' });
  };
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const id = req.get(SIM_HEADER);
    if (!id) return next();
    let session: SimSession | undefined;
    try {
      session = await store.resolve(id);
    } catch (err) {
      // The session can't be read (database unreachable, and no copy on this instance yet):
      // serve the request unsimulated rather than failing it.
      console.warn(`simulation: session lookup failed (${(err as Error).message})`);
      return next();
    }
    if (!session) return next();

    const profile = store.currentProfile(session);
    const stats = session.pending;
    const rTimeout = session.rng();
    const rFail = session.rng();
    const rJitter = session.rng();
    stats.requests++;
    res.setHeader('X-WebPulse-Simulated', '1');

    let fault: 'disconnect' | 'timeout' | null = null;
    let delay = 0;
    if (profile.offline) {
      stats.disconnects++;
      fault = 'disconnect';
    } else if (rTimeout < profile.timeoutRate) {
      stats.timeouts++;
      fault = 'timeout';
    } else {
      delay = Math.max(0, Math.round(profile.latencyMs + (rJitter * 2 - 1) * profile.jitterMs));
      if (delay > 0) {
        stats.delayed++;
        stats.totalDelayMs += delay;
      }
      if (rFail < profile.failureRate) stats.failures++;
    }

    // Share this instance's counts (at most once per second); never fail the request over it.
    await store.flush(session).catch((err: unknown) => {
      console.warn(`simulation: could not save stats (${(err as Error).message})`);
    });

    if (fault === 'disconnect') {
      drop(req, res);
      return;
    }
    if (fault === 'timeout') {
      const timer = setTimeout(() => drop(req, res), hangMs);
      res.on('close', () => clearTimeout(timer));
      return;
    }

    const proceed = () => {
      if (res.writableEnded || res.destroyed) return;
      if (rFail < profile.failureRate) {
        res.status(503).set('Retry-After', '1').json({ error: 'simulated failure' });
        return;
      }
      next();
    };
    if (delay === 0) return proceed();
    const timer = setTimeout(proceed, delay);
    res.on('close', () => clearTimeout(timer));
  };
}
