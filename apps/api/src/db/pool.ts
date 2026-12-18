import { Pool } from 'pg';

let appPool: Pool | undefined;

export function createPool(connectionString: string): Pool {
  const normalized = connectionString.trim();
  if (!normalized) {
    throw new Error('A database connection string is required.');
  }
  return new Pool({ connectionString: normalized });
}

// The pool is created lazily so importing the app never requires DATABASE_URL
// or opens a database connection.
export function getPool(): Pool {
  if (!appPool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString?.trim()) {
      throw new Error('DATABASE_URL is required.');
    }
    appPool = createPool(connectionString);
  }
  return appPool;
}

export async function closePool(): Promise<void> {
  if (!appPool) return;
  const pool = appPool;
  appPool = undefined;
  await pool.end();
}

export function safeErrorMessage(error: unknown): string {
  let message = error instanceof Error && error.message ? error.message : 'Unknown error.';
  for (const variable of ['DATABASE_URL', 'TEST_DATABASE_URL']) {
    const value = process.env[variable]?.trim();
    if (value) message = message.replaceAll(value, '[redacted]');
  }
  return message;
}
