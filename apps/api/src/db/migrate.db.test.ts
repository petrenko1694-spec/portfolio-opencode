import { describe, expect, it } from 'vitest';
import { useTestDatabase } from '../test/db.ts';
import { applyMigrations } from './migrate.ts';

const pool = useTestDatabase();

describe('applyMigrations', () => {
  it('creates the initial tables and records the migration once', async () => {
    const tables = await pool.query<{ table_name: string }>(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = ANY($1::text[])
       ORDER BY table_name`,
      [['app_meta', 'schema_migrations', 'solve_attempts', 'word_patterns']],
    );
    expect(tables.rows.map((row) => row.table_name)).toEqual([
      'app_meta',
      'schema_migrations',
      'solve_attempts',
      'word_patterns',
    ]);

    const migrations = await pool.query<{ version: string }>(
      'SELECT version FROM schema_migrations ORDER BY version',
    );
    expect(migrations.rows.map((row) => row.version)).toEqual(['001_initial_schema.sql']);

    const appliedNow = await applyMigrations(pool);

    expect(appliedNow).toEqual([]);
    const migrationsAgain = await pool.query<{ version: string }>(
      'SELECT version FROM schema_migrations ORDER BY version',
    );
    expect(migrationsAgain.rows.map((row) => row.version)).toEqual(['001_initial_schema.sql']);
  });
});
