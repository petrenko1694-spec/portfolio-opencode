import { describe, expect, it } from 'vitest';
import { useTestDatabase } from '../test/db.ts';
import { applyMigrations, MIGRATION_LOCK_KEY } from './migrate.ts';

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
    expect(migrations.rows.map((row) => row.version)).toEqual([
      '001_initial_schema.sql',
      '002_review_schedule.sql',
    ]);

    const appliedNow = await applyMigrations(pool);

    expect(appliedNow).toEqual([]);
    const migrationsAgain = await pool.query<{ version: string }>(
      'SELECT version FROM schema_migrations ORDER BY version',
    );
    expect(migrationsAgain.rows.map((row) => row.version)).toEqual([
      '001_initial_schema.sql',
      '002_review_schedule.sql',
    ]);
  });

  it('backfills existing rows to box level 1 due immediately and sets next_review_at NOT NULL', async () => {
    await pool.query('ALTER TABLE word_patterns DROP COLUMN box_level, DROP COLUMN next_review_at');
    await pool.query("DELETE FROM schema_migrations WHERE version = '002_review_schedule.sql'");
    await pool.query(
      `INSERT INTO word_patterns (word, created_at)
       VALUES ('SLATE', '2025-05-01T12:34:56.789Z')`,
    );

    const appliedNow = await applyMigrations(pool);

    expect(appliedNow).toEqual(['002_review_schedule.sql']);
    const rows = await pool.query<{
      box_level: number;
      next_review_at: Date;
      created_at: Date;
    }>('SELECT box_level, next_review_at, created_at FROM word_patterns');
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0]?.box_level).toBe(1);
    expect(rows.rows[0]?.created_at.toISOString()).toBe('2025-05-01T12:34:56.789Z');
    expect(rows.rows[0]?.next_review_at.toISOString()).toBe(
      rows.rows[0]?.created_at.toISOString(),
    );
    await expect(
      pool.query("INSERT INTO word_patterns (word) VALUES ('EAT')"),
    ).rejects.toThrow(/next_review_at/);
  });

  it('serializes concurrent migration runs with an advisory lock', async () => {
    await pool.query('ALTER TABLE word_patterns DROP COLUMN box_level, DROP COLUMN next_review_at');
    await pool.query("DELETE FROM schema_migrations WHERE version = '002_review_schedule.sql'");
    await pool.query(
      `INSERT INTO word_patterns (word, created_at)
       VALUES ('SLATE', '2025-05-01T12:34:56.789Z')`,
    );

    const blocker = await pool.connect();
    let migrating: Promise<string[]> | undefined;
    try {
      await blocker.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [
        MIGRATION_LOCK_KEY,
      ]);
      let settled = false;
      migrating = applyMigrations(pool).then((applied) => {
        settled = true;
        return applied;
      });

      // Give the runner a chance to advance if it does not wait for the lock.
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(settled).toBe(false);

      await blocker.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [
        MIGRATION_LOCK_KEY,
      ]);
      const applied = await migrating;
      expect(applied).toEqual(['002_review_schedule.sql']);

      const second = await applyMigrations(pool);
      expect(second).toEqual([]);
      const rows = await pool.query<{ box_level: number; next_review_at: Date; created_at: Date }>(
        'SELECT box_level, next_review_at, created_at FROM word_patterns',
      );
      expect(rows.rows).toHaveLength(1);
      expect(rows.rows[0]?.box_level).toBe(1);
      expect(rows.rows[0]?.next_review_at.toISOString()).toBe(
        rows.rows[0]?.created_at.toISOString(),
      );
    } finally {
      await blocker
        .query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [MIGRATION_LOCK_KEY])
        .catch(() => undefined);
      blocker.release();
    }
  });
});
