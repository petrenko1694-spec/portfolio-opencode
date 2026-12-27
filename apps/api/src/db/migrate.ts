import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Pool } from 'pg';

// Resolves to apps/api/migrations from both src/db and dist/db.
const migrationsDir = fileURLToPath(new URL('../../migrations/', import.meta.url));

export const MIGRATION_LOCK_KEY = 'schema-migrations';

export async function applyMigrations(pool: Pool): Promise<string[]> {
  const client = await pool.connect();
  try {
    // Serialize concurrent runners (for example startup and `npm run db:seed`) so only one
    // discovers and applies each migration while the others observe the committed version.
    await client.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [MIGRATION_LOCK_KEY]);
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          version text PRIMARY KEY,
          applied_at timestamptz NOT NULL DEFAULT now()
        )
      `);

      const files = (await readdir(migrationsDir)).filter((name) => name.endsWith('.sql')).sort();
      const appliedNow: string[] = [];

      for (const file of files) {
        const existing = await client.query<{ version: string }>(
          'SELECT version FROM schema_migrations WHERE version = $1',
          [file],
        );
        if ((existing.rowCount ?? 0) > 0) continue;

        const sql = await readFile(path.join(migrationsDir, file), 'utf8');
        try {
          await client.query('BEGIN');
          await client.query(sql);
          await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [file]);
          await client.query('COMMIT');
          appliedNow.push(file);
        } catch (error) {
          await client.query('ROLLBACK').catch(() => undefined);
          throw error;
        }
      }

      return appliedNow;
    } finally {
      await client
        .query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [MIGRATION_LOCK_KEY])
        .catch(() => undefined);
    }
  } finally {
    client.release();
  }
}
