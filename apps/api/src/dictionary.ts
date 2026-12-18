import { readFileSync } from 'node:fs';

const WORD_PATTERN = /^[A-Z]{2,15}$/;

// Split the bundled word list into the in-memory DictionaryWord list: trim, uppercase, keep
// only A–Z words of 2–15 letters, drop duplicates and keep the file order.
export function parseDictionaryWords(contents: string): string[] {
  const words: string[] = [];
  const seen = new Set<string>();

  for (const line of contents.split(/\r?\n/)) {
    const word = line.trim().toUpperCase();
    if (!WORD_PATTERN.test(word) || seen.has(word)) continue;
    seen.add(word);
    words.push(word);
  }

  return words;
}

// Resolves to apps/api/assets/words.txt from both src/ and dist/.
const dictionaryPath = new URL('../assets/words.txt', import.meta.url);

export function readDictionaryWords(): string[] {
  return parseDictionaryWords(readFileSync(dictionaryPath, 'utf8'));
}
