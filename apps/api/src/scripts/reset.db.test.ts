import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { getTestDatabaseUrl, useTestDatabase } from '../test/db.ts';

const pool = useTestDatabase();
const repoRoot = fileURLToPath(new URL('../../../..', import.meta.url));

describe('db:reset', () => {
  it('drops all app tables using only TEST_DATABASE_URL', async () => {
    const result = spawnSync(process.execPath, ['apps/api/src/scripts/reset.ts'], {
      cwd: repoRoot,
      env: {
        ...process.env,
        TEST_DATABASE_URL: getTestDatabaseUrl(),
        // A reset must work with this deliberately unusable URL and never fall back to it.
        DATABASE_URL: 'postgresql://unused:unused@127.0.0.1:1/unused',
      },
      encoding: 'utf8',
    });

    expect(result.status).toBe(0);
    const remaining = await pool.query<{
      solve_attempts: string | null;
      word_patterns: string | null;
      app_meta: string | null;
      schema_migrations: string | null;
    }>(`SELECT
         to_regclass('public.solve_attempts') AS solve_attempts,
         to_regclass('public.word_patterns') AS word_patterns,
         to_regclass('public.app_meta') AS app_meta,
         to_regclass('public.schema_migrations') AS schema_migrations`);
    expect(remaining.rows[0]).toEqual({
      solve_attempts: null,
      word_patterns: null,
      app_meta: null,
      schema_migrations: null,
    });
  });
});
