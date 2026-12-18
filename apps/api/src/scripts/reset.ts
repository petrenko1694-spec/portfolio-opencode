import { createPool, safeErrorMessage } from '../db/pool.ts';

const DROP_APP_TABLES_SQL =
  'DROP TABLE IF EXISTS solve_attempts, word_patterns, app_meta, schema_migrations CASCADE';

async function main() {
  let pool: ReturnType<typeof createPool> | undefined;
  try {
    const testDatabaseUrl = process.env.TEST_DATABASE_URL;
    if (!testDatabaseUrl?.trim()) {
      throw new Error('TEST_DATABASE_URL is required to run db:reset.');
    }
    pool = createPool(testDatabaseUrl);
    await pool.query(DROP_APP_TABLES_SQL);
  } catch (error) {
    console.error(safeErrorMessage(error));
    process.exitCode = 1;
  } finally {
    await pool?.end().catch(() => undefined);
  }
}

await main();
