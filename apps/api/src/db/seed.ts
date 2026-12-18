import type { Pool } from 'pg';
import { applyMigrations } from './migrate.ts';
import { readStarterPack, type StarterPackWord } from './starterPack.ts';

export const STARTER_PACK_MARKER = 'starter_pack_seeded';

export type SeedResult = { seeded: true; inserted: number } | { seeded: false };

export function formatSeedResult(result: SeedResult): string {
  if (!result.seeded) return 'Starter Pack already seeded: skipped.';
  return `Starter Pack seeded: ${result.inserted} patterns.`;
}

export async function seedStarterPack(
  pool: Pool,
  entries: readonly StarterPackWord[],
): Promise<SeedResult> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const claim = await client.query<{ key: string }>(
      `INSERT INTO app_meta (key) VALUES ($1)
       ON CONFLICT (key) DO NOTHING
       RETURNING key`,
      [STARTER_PACK_MARKER],
    );
    if ((claim.rowCount ?? 0) === 0) {
      await client.query('COMMIT');
      return { seeded: false };
    }

    let inserted = 0;
    for (const entry of entries) {
      const result = await client.query<{ id: number }>(
        `INSERT INTO word_patterns (word, clue_note, tag)
         VALUES ($1, $2, $3)
         ON CONFLICT (word) DO NOTHING
         RETURNING id`,
        [entry.word, entry.clueNote, entry.tag],
      );
      inserted += result.rowCount ?? 0;
    }

    await client.query('COMMIT');
    return { seeded: true, inserted };
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Preserve the original failure if the connection cannot roll back.
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function initializeDatabase(
  pool: Pool,
  entries?: readonly StarterPackWord[],
): Promise<SeedResult> {
  await applyMigrations(pool);
  return seedStarterPack(pool, entries ?? readStarterPack());
}
