import { readFileSync } from 'node:fs';
import type { StarterPackWord } from '../repositories/types.ts';
import { isRecord, validateNewPattern } from '../validation.ts';

export type { StarterPackWord } from '../repositories/types.ts';

export function parseStarterPack(contents: string): StarterPackWord[] {
  const parsed: unknown = JSON.parse(contents);
  if (!isRecord(parsed) || !isRecord(parsed.deck) || !Array.isArray(parsed.deck.words)) {
    throw new Error('data/seed.json must contain a deck.words array.');
  }

  return parsed.deck.words.map((entry, index) => {
    if (!isRecord(entry)) {
      throw new Error(`Starter Pack entry ${index + 1} must be an object.`);
    }
    const validation = validateNewPattern(entry);
    if (!validation.ok) {
      throw new Error(
        `Starter Pack entry ${index + 1} is invalid (${validation.code}): ${validation.message}`,
      );
    }
    return validation.value;
  });
}

// Resolves to the repository root's data/seed.json from src/db and dist/db.
const starterPackPath = new URL('../../../../data/seed.json', import.meta.url);

export function readStarterPack(): StarterPackWord[] {
  return parseStarterPack(readFileSync(starterPackPath, 'utf8'));
}
