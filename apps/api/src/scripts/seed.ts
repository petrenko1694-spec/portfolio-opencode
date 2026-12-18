import { closePool, getPool, safeErrorMessage } from '../db/pool.ts';
import { formatSeedResult, initializeDatabase } from '../db/seed.ts';

async function main() {
  try {
    const result = await initializeDatabase(getPool());
    console.log(formatSeedResult(result));
  } catch (error) {
    console.error(safeErrorMessage(error));
    process.exitCode = 1;
  } finally {
    await closePool().catch(() => undefined);
  }
}

await main();
