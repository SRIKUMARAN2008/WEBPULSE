import { z } from 'zod';

const bool = z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1');

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(0).max(65535).default(8787),
  /** Hosted Postgres. When unset, an embedded PGlite database is used. */
  DATABASE_URL: z.string().url().optional(),
  /**
   * Direct (non-pooled) connection for schema migrations, e.g. Neon's DATABASE_URL_UNPOOLED.
   * Migrations fall back to DATABASE_URL when unset.
   */
  DATABASE_URL_UNPOOLED: z.string().url().optional(),
  /** PGlite data directory. "memory" keeps everything in memory (tests). */
  PGLITE_DIR: z.string().min(1).default('.pglite'),
  SIMULATION_ENABLED: bool.default('false'),
  /** How long a simulated timeout holds the connection before destroying it (ms). */
  SIM_HANG_MS: z.coerce.number().int().min(100).max(120_000).default(30_000),
  /**
   * How a simulated dropped connection is delivered. "socket" destroys the TCP connection (a
   * long-running server). "signal" answers 502 with X-WebPulse-Simulated-Fault: disconnect, for
   * serverless hosts that would otherwise turn a destroyed socket into their own HTTP 500; the
   * WebPulse clients treat it exactly like a network error. The Vercel entry defaults to "signal".
   */
  SIM_DROP_MODE: z.enum(['socket', 'signal']).default('socket'),
  /** Comma-separated list of allowed browser origins for cross-origin requests. */
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:5173,http://127.0.0.1:5173')
    .transform((v) =>
      v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  /** Requests per minute per IP on write and sync routes. */
  RATE_LIMIT_PER_MIN: z.coerce.number().int().min(1).default(1200),
  /** Number of proxy hops to trust for the client IP (1 on Render/Railway/Fly). */
  TRUST_PROXY: z.coerce.number().int().min(0).max(10).default(0),
  LOG_REQUESTS: bool.default('true'),
  /** Directory of the built web app to serve; unset in development (Vite serves it). */
  WEB_DIST: z.string().optional(),
});

export type Config = z.infer<typeof EnvSchema>;

export function loadConfig(env: Record<string, string | undefined>): Config {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid environment configuration:\n  ${details.join('\n  ')}`);
  }
  return parsed.data;
}
