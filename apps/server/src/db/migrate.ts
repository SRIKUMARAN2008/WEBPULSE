import type { Db } from './client.js';

interface Migration {
  name: string;
  sql: string;
}

/** Ordered, append-only. Never edit a migration that has shipped; add a new one. */
export const MIGRATIONS: Migration[] = [
  {
    name: '001_init',
    sql: `
CREATE TABLE workspaces (
  id uuid PRIMARY KEY,
  token_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE tasks (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  title text NOT NULL,
  done boolean NOT NULL,
  priority text NOT NULL CHECK (priority IN ('low', 'normal', 'high')),
  version integer NOT NULL CHECK (version >= 1),
  updated_at timestamptz NOT NULL,
  deleted_at timestamptz,
  PRIMARY KEY (workspace_id, id)
);

CREATE TABLE notes (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  version integer NOT NULL CHECK (version >= 1),
  updated_at timestamptz NOT NULL,
  deleted_at timestamptz,
  PRIMARY KEY (workspace_id, id)
);

CREATE TABLE processed_ops (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  op_id uuid NOT NULL,
  result jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, op_id)
);

CREATE TABLE change_log (
  seq bigserial PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  entity_type text NOT NULL CHECK (entity_type IN ('task', 'note')),
  entity_id uuid NOT NULL,
  version integer NOT NULL,
  op text NOT NULL CHECK (op IN ('create', 'update', 'delete')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX change_log_workspace_seq ON change_log (workspace_id, seq);
`,
  },
];

export async function migrate(db: Db): Promise<string[]> {
  await db.exec(`
CREATE TABLE IF NOT EXISTS schema_migrations (
  name text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);`);
  const { rows } = await db.query<{ name: string }>('SELECT name FROM schema_migrations');
  const applied = new Set(rows.map((r) => r.name));
  const ran: string[] = [];
  for (const m of MIGRATIONS) {
    if (applied.has(m.name)) continue;
    await db.transaction(async (tx) => {
      // Statements run one at a time so the same code works on pg and PGlite inside a transaction.
      for (const statement of m.sql
        .split(/;\s*\n/)
        .map((s) => s.trim())
        .filter(Boolean)) {
        await tx.query(statement);
      }
      await tx.query('INSERT INTO schema_migrations (name) VALUES ($1)', [m.name]);
    });
    ran.push(m.name);
  }
  return ran;
}
