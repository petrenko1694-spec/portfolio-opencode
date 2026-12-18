import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = fileURLToPath(new URL('../../../..', import.meta.url));
const seedScript = 'apps/api/src/scripts/seed.ts';
const resetScript = 'apps/api/src/scripts/reset.ts';

function runWithoutDatabaseEnv(script: string) {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.DATABASE_URL;
  delete env.TEST_DATABASE_URL;
  return spawnSync(process.execPath, [script], {
    cwd: repoRoot,
    env,
    encoding: 'utf8',
  });
}

describe('database CLI scripts without configuration', () => {
  it('seed exits non-zero when DATABASE_URL is missing', () => {
    const result = runWithoutDatabaseEnv(seedScript);

    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('DATABASE_URL is required.');
  });

  it('reset exits non-zero when TEST_DATABASE_URL is missing', () => {
    const result = runWithoutDatabaseEnv(resetScript);

    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('TEST_DATABASE_URL is required');
  });
});
