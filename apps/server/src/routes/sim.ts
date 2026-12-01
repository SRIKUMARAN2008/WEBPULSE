import { SCENARIOS, ScenarioSchema, SIM_PRESETS, SimProfileSchema } from '@webpulse/core';
import { Router } from 'express';
import { z } from 'zod';
import type { Config } from '../config.js';
import { HttpError } from '../lib/http.js';
import type { SimSessionStore, SimSessionView } from '../sim/sessions.js';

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

  const id = (raw: unknown): string => z.string().uuid().parse(raw);
  const found = (view: SimSessionView | undefined): SimSessionView => {
    if (!view) throw new HttpError(404, 'unknown simulation session');
    return view;
  };

  r.post('/sessions', async (req, res) => {
    const { seed } = z.object({ seed: SeedSchema.optional() }).parse(req.body ?? {});
    res.status(201).json(await store.create(seed));
  });

  r.get('/sessions/:id', async (req, res) => {
    res.json(found(await store.view(id(req.params.id))));
  });

  r.put('/sessions/:id/profile', async (req, res) => {
    const sessionId = id(req.params.id);
    const body = ProfileBodySchema.parse(req.body);
    const view =
      'preset' in body
        ? await store.setProfile(sessionId, SIM_PRESETS[body.preset], body.preset)
        : await store.setProfile(sessionId, body.profile, null);
    res.json(found(view));
  });

  r.post('/sessions/:id/scenario', async (req, res) => {
    const sessionId = id(req.params.id);
    const body = ScenarioBodySchema.parse(req.body ?? {});
    const def = body.scenario ?? (body.name ? SCENARIOS[body.name] : undefined);
    if (!def) throw new HttpError(400, 'give a scenario name or a scenario definition');
    res.json(found(await store.startScenario(sessionId, def, body.seed)));
  });

  r.post('/sessions/:id/reset', async (req, res) => {
    res.json(found(await store.reset(id(req.params.id))));
  });

  r.delete('/sessions/:id', async (req, res) => {
    if (!(await store.delete(id(req.params.id)))) {
      throw new HttpError(404, 'unknown simulation session');
    }
    res.status(204).end();
  });

  return r;
}
