import { SCENARIOS, ScenarioSchema, SIM_PRESETS, SimProfileSchema } from '@webpulse/core';
import { Router } from 'express';
import { z } from 'zod';
import type { Config } from '../config.js';
import { HttpError } from '../lib/http.js';
import type { SimSession, SimSessionStore } from '../sim/sessions.js';

const SeedSchema = z
  .number()
  .int()
  .min(0)
  .max(2 ** 32 - 1);

const ProfileBodySchema = z.union([
  z.object({ preset: z.enum(Object.keys(SIM_PRESETS) as [keyof typeof SIM_PRESETS]) }),
  z.object({ profile: SimProfileSchema }),
]);

const ScenarioBodySchema = z.object({
  name: z.enum(Object.keys(SCENARIOS) as [keyof typeof SCENARIOS]).optional(),
  scenario: ScenarioSchema.optional(),
  seed: SeedSchema.optional(),
});

/** Simulation Lab control routes. Never subject to fault injection. */
export function simRoutes(store: SimSessionStore, config: Config): Router {
  const r = Router();

  r.get('/', (_req, res) => {
    res.json({
      enabled: config.SIMULATION_ENABLED,
      presets: SIM_PRESETS,
      scenarios: Object.values(SCENARIOS),
    });
  });

  r.use((_req, _res, next) => {
    if (!config.SIMULATION_ENABLED) {
      throw new HttpError(403, 'simulation is disabled (set SIMULATION_ENABLED=true)');
    }
    next();
  });

  const load = (id: unknown): SimSession => {
    const session = store.get(z.string().uuid().parse(id));
    if (!session) throw new HttpError(404, 'unknown simulation session');
    return session;
  };

  r.post('/sessions', (req, res) => {
    const { seed } = z.object({ seed: SeedSchema.optional() }).parse(req.body ?? {});
    res.status(201).json(store.view(store.create(seed)));
  });

  r.get('/sessions/:id', (req, res) => {
    res.json(store.view(load(req.params.id)));
  });

  r.put('/sessions/:id/profile', (req, res) => {
    const session = load(req.params.id);
    const body = ProfileBodySchema.parse(req.body);
    if ('preset' in body) store.setProfile(session, SIM_PRESETS[body.preset], body.preset);
    else store.setProfile(session, body.profile, null);
    res.json(store.view(session));
  });

  r.post('/sessions/:id/scenario', (req, res) => {
    const session = load(req.params.id);
    const body = ScenarioBodySchema.parse(req.body ?? {});
    const def = body.scenario ?? (body.name ? SCENARIOS[body.name] : undefined);
    if (!def) throw new HttpError(400, 'give a scenario name or a scenario definition');
    store.startScenario(session, def, body.seed);
    res.json(store.view(session));
  });

  r.post('/sessions/:id/reset', (req, res) => {
    const session = load(req.params.id);
    store.reset(session);
    res.json(store.view(session));
  });

  r.delete('/sessions/:id', (req, res) => {
    load(req.params.id);
    store.delete(String(req.params.id));
    res.status(204).end();
  });

  return r;
}
