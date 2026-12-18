import { readFileSync } from 'node:fs';

export interface StarterPackWord {
  word: string;
  clueNote: string | null;
  tag: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function optionalText(value: unknown, field: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    throw new Error(`Starter Pack field "${field}" must be a string or null.`);
  }
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

export function parseStarterPack(contents: string): StarterPackWord[] {
  const parsed: unknown = JSON.parse(contents);
  if (!isRecord(parsed) || !isRecord(parsed.deck) || !Array.isArray(parsed.deck.words)) {
    throw new Error('data/seed.json must contain a deck.words array.');
  }

  return parsed.deck.words.map((entry, index) => {
    if (!isRecord(entry) || typeof entry.word !== 'string') {
      throw new Error(`Starter Pack entry ${index + 1} must have a string word.`);
    }
    const clueNote = optionalText(entry.clueNote, 'clueNote');
    const tag = optionalText(entry.tag, 'tag');
    return {
      word: entry.word.trim().toUpperCase(),
      clueNote,
      tag: tag === null ? null : tag.toLowerCase(),
    };
  });
}

// Resolves to the repository root's data/seed.json from src/db and dist/db.
const starterPackPath = new URL('../../../../data/seed.json', import.meta.url);

export function readStarterPack(): StarterPackWord[] {
  return parseStarterPack(readFileSync(starterPackPath, 'utf8'));
}
