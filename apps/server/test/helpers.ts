import { randomUUID } from 'node:crypto';
import type { Operation } from '@webpulse/core';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createPgliteDb, type Db } from '../src/db/client.js';
import { migrate } from '../src/db/migrate.js';

export async function makeApp(env: Record<string, string> = {}) {
  const config = loadConfig({
    NODE_ENV: 'test',
    PGLITE_DIR: 'memory',
    LOG_REQUESTS: 'false',
    ...env,
  });
  const db: Db = await createPgliteDb('memory');
  await migrate(db);
  const app = createApp({ config, db });
  return { app, db, config };
}

export async function newWorkspace(app: Parameters<typeof request>[0]) {
  const res = await request(app).post('/api/workspaces').expect(201);
  const token = res.body.token as string;
  return { token, workspaceId: res.body.workspaceId as string, auth: `Bearer ${token}` };
}

export function op(over: Partial<Operation> & Pick<Operation, 'type'>): Operation {
  return {
    opId: randomUUID(),
    entityType: 'task',
    entityId: randomUUID(),
    payload: {},
    baseVersion: 0,
    createdAt: Date.now(),
    ...over,
  };
}
