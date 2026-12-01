import type { NextFunction, Request, Response } from 'express';
import type { SimSessionStore } from '../sim/sessions.js';

export const SIM_HEADER = 'x-webpulse-sim';

/**
 * Real fault injection for requests carrying an X-WebPulse-Sim session header:
 * added latency with jitter, HTTP 503s, hangs past the client timeout, and destroyed sockets.
 * Every request draws the same number of random values, so a seeded scenario is repeatable.
 * Mounted after /api/sim, so the control routes (and Reset) always work.
 */
export function simulation(store: SimSessionStore, hangMs: number) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const id = req.get(SIM_HEADER);
    if (!id) return next();
    const session = store.get(id);
    if (!session) return next();

    const profile = store.currentProfile(session);
    const stats = session.stats;
    const rTimeout = session.rng();
    const rFail = session.rng();
    const rJitter = session.rng();
    stats.requests++;
    res.setHeader('X-WebPulse-Simulated', '1');

    if (profile.offline) {
      stats.disconnects++;
      req.socket.destroy();
      return;
    }

    if (rTimeout < profile.timeoutRate) {
      stats.timeouts++;
      const timer = setTimeout(() => req.socket.destroy(), hangMs);
      res.on('close', () => clearTimeout(timer));
      return;
    }

    const delay = Math.max(0, Math.round(profile.latencyMs + (rJitter * 2 - 1) * profile.jitterMs));
    const proceed = () => {
      if (res.writableEnded || res.destroyed) return;
      if (rFail < profile.failureRate) {
        stats.failures++;
        res.status(503).set('Retry-After', '1').json({ error: 'simulated failure' });
        return;
      }
      next();
    };
    if (delay === 0) return proceed();
    stats.delayed++;
    stats.totalDelayMs += delay;
    const timer = setTimeout(proceed, delay);
    res.on('close', () => clearTimeout(timer));
  };
}
