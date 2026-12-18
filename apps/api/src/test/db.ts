import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach } from 'vitest';
import { applyMigrations } from '../db/migrate.ts';
import { createPool } from '../db/pool.ts';

export function getTestDatabaseUrl(): string {
  const url = process.env.TEST_DATABASE_URL;
  if (!url?.trim()) {
    throw new Error('TEST_DATABASE_URL is required to run real-Postgres tests.');
  }
  return url;
}

// Keeps schema_migrations intact so migrations are not re-applied before every test.
export const TRUNCATE_APP_TABLES_SQL =
  'TRUNCATE solve_attempts, word_patterns, app_meta RESTART IDENTITY CASCADE';

export function useTestDatabase(): Pool {
  const pool = createPool(getTestDatabaseUrl());

  beforeAll(async () => {
    await applyMigrations(pool);
  });

  beforeEach(async () => {
    await pool.query(TRUNCATE_APP_TABLES_SQL);
  });

  afterAll(async () => {
    await pool.end();
  });

  return pool;
}
