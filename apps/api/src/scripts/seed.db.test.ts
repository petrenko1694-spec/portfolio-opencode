import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readStarterPack } from '../db/starterPack.ts';
import { getTestDatabaseUrl, useTestDatabase } from '../test/db.ts';

const pool = useTestDatabase();
const repoRoot = fileURLToPath(new URL('../../../..', import.meta.url));
const seedScript = 'apps/api/src/scripts/seed.ts';
const resetScript = 'apps/api/src/scripts/reset.ts';

function runScript(script: string, env: NodeJS.ProcessEnv) {
  return spawnSync(process.execPath, [script], {
    cwd: repoRoot,
    env,
    encoding: 'utf8',
  });
}

describe('seed CLI', () => {
  it('applies migrations, seeds once with exact output and skips the second run', async () => {
    await pool.query(
      'DROP TABLE IF EXISTS solve_attempts, word_patterns, app_meta, schema_migrations CASCADE',
    );

    const first = runScript(seedScript, {
      ...process.env,
      DATABASE_URL: getTestDatabaseUrl(),
    });

    const count = readStarterPack().length;
    expect(first.status).toBe(0);
    expect(first.stdout).toBe(`Starter Pack seeded: ${count} patterns.\n`);
    const rows = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM word_patterns',
    );
    expect(rows.rows[0]?.count).toBe(count);

    const second = runScript(seedScript, {
      ...process.env,
      DATABASE_URL: getTestDatabaseUrl(),
    });

    expect(second.status).toBe(0);
    expect(second.stdout).toBe('Starter Pack already seeded: skipped.\n');
    const rowsAfter = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM word_patterns',
    );
    expect(rowsAfter.rows[0]?.count).toBe(count);
  });

  it('fails without printing secrets when DATABASE_URL is missing', () => {
    const env: NodeJS.ProcessEnv = { ...process.env };
    delete env.DATABASE_URL;

    const result = runScript(seedScript, env);

    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('DATABASE_URL is required.');
    expect(result.stderr).not.toContain(getTestDatabaseUrl());
  });

  it('fails db:reset when TEST_DATABASE_URL is missing and leaves tables alone', async () => {
    const env: NodeJS.ProcessEnv = { ...process.env };
    delete env.TEST_DATABASE_URL;

    const result = runScript(resetScript, env);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('TEST_DATABASE_URL is required');
    const table = await pool.query<{ name: string | null }>(
      "SELECT to_regclass('public.word_patterns') AS name",
    );
    expect(table.rows[0]?.name).toBe('word_patterns');
  });
});
