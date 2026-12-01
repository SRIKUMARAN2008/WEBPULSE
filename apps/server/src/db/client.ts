import pg from 'pg';

export interface Queryable {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
}

export interface Db extends Queryable {
  readonly kind: 'pglite' | 'postgres';
  /** Runs fn in a transaction; rolls back if it throws. */
  transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
  /** Runs a multi-statement SQL script with no parameters. */
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
}

export async function createPgliteDb(dataDir: string): Promise<Db> {
  // Loaded on demand: hosted deployments (DATABASE_URL set) never need PGlite or its WASM files,
  // which lets the serverless bundle leave it out.
  const { PGlite } = await import('@electric-sql/pglite');
  const lite = dataDir === 'memory' ? await PGlite.create() : await PGlite.create(dataDir);
  return {
    kind: 'pglite',
    async query<T>(sql: string, params: unknown[] = []) {
      const r = await lite.query<T>(sql, params);
      return { rows: r.rows };
    },
    async transaction<T>(fn: (tx: Queryable) => Promise<T>) {
      return lite.transaction(async (tx) =>
        fn({
          async query<R>(sql: string, params: unknown[] = []) {
            const r = await tx.query<R>(sql, params);
            return { rows: r.rows };
          },
        }),
      );
    },
    async exec(sql: string) {
      await lite.exec(sql);
    },
    async close() {
      await lite.close();
    },
  };
}

export function createPostgresDb(connectionString: string, options: { max?: number } = {}): Db {
  const pool = new pg.Pool({
    connectionString,
    max: options.max ?? 10,
    // Neon scales idle computes to zero; the first connection after that can take a few seconds.
    connectionTimeoutMillis: 15_000,
    idleTimeoutMillis: 30_000,
    // Keeps idle sockets alive through NAT/proxy idle timeouts so the pool hands out fewer
    // silently dead connections (ECONNRESET on first use).
    keepAlive: true,
  });
  // A connection can be dropped at any time (compute suspend, pooler restart, network reset).
  // pg emits that as an 'error' event on the client, and with no listener Node exits. The
  // pool's 'error' covers idle clients; the per-client listener covers checked-out ones, whose
  // in-flight query rejects on its own.
  pool.on('error', (err) => {
    console.warn(`postgres: idle client error (${err.message}); the pool will reconnect`);
  });
  pool.on('connect', (client) => {
    client.on('error', (err) => {
      console.warn(`postgres: connection error (${err.message})`);
    });
  });
  const wrap = (client: pg.Pool | pg.PoolClient): Queryable => ({
    async query<T>(sql: string, params: unknown[] = []) {
      const r = await client.query(sql, params);
      return { rows: r.rows as T[] };
    },
  });
  return {
    kind: 'postgres',
    ...wrap(pool),
    async transaction<T>(fn: (tx: Queryable) => Promise<T>) {
      const client = await pool.connect();
      let broken: Error | undefined;
      try {
        await client.query('BEGIN');
        const result = await fn(wrap(client));
        await client.query('COMMIT');
        return result;
      } catch (err) {
        try {
          await client.query('ROLLBACK');
        } catch (rollbackErr) {
          // The connection is unusable; release(err) makes the pool destroy it, not reuse it.
          broken = rollbackErr instanceof Error ? rollbackErr : new Error(String(rollbackErr));
        }
        throw err;
      } finally {
        client.release(broken);
      }
    },
    async exec(sql: string) {
      await pool.query(sql);
    },
    async close() {
      await pool.end();
    },
  };
}

export async function createDb(options: {
  databaseUrl?: string;
  pgliteDir: string;
  poolMax?: number;
}): Promise<Db> {
  return options.databaseUrl
    ? createPostgresDb(options.databaseUrl, { max: options.poolMax })
    : createPgliteDb(options.pgliteDir);
}
