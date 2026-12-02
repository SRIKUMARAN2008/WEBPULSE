import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { errorHandler } from '../src/middleware/errors.js';

function appThrowing(err: unknown) {
  const app = express();
  app.get('/', () => {
    throw err;
  });
  app.use(errorHandler);
  return app;
}

describe('errorHandler', () => {
  it('answers a Postgres unique violation (a write race) with a retryable 409, not a 500', async () => {
    const err = Object.assign(new Error('duplicate key value violates unique constraint'), {
      code: '23505',
    });
    const res = await request(appThrowing(err)).get('/');
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: 'concurrent write, retry' });
  });

  it('hides unexpected errors behind a generic 500', async () => {
    const original = console.error;
    console.error = () => undefined;
    try {
      const res = await request(appThrowing(new Error('secret detail'))).get('/');
      expect(res.status).toBe(500);
      expect(JSON.stringify(res.body)).not.toContain('secret');
    } finally {
      console.error = original;
    }
  });
});
