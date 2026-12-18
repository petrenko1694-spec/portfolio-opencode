import { describe, expect, it } from 'vitest';
import { parseStarterPack, readStarterPack } from './starterPack.ts';

describe('parseStarterPack', () => {
  it('keeps only word, clueNote and tag, ignoring deck metadata, attempts and timestamps', () => {
    const contents = JSON.stringify({
      deck: {
        name: 'Ignore me',
        description: 'Ignore me too',
        words: [
          {
            id: 99,
            word: ' slate ',
            clueNote: ' Note ',
            tag: ' Anagram-Family ',
            length: 10,
            createdAt: '2020-01-01T00:00:00Z',
            attempts: [{ attemptId: 'att-1', solved: true }],
          },
          { word: 'adieu' },
        ],
      },
    });

    expect(parseStarterPack(contents)).toEqual([
      { word: 'SLATE', clueNote: 'Note', tag: 'anagram-family' },
      { word: 'ADIEU', clueNote: null, tag: null },
    ]);
  });

  it('treats blank optional values as null', () => {
    const contents = JSON.stringify({
      deck: { words: [{ word: 'CRWTH', clueNote: '   ', tag: '' }] },
    });

    expect(parseStarterPack(contents)).toEqual([{ word: 'CRWTH', clueNote: null, tag: null }]);
  });

  it('rejects a file without deck.words', () => {
    expect(() => parseStarterPack(JSON.stringify({ deck: {} }))).toThrow('deck.words');
  });
});

describe('readStarterPack', () => {
  it('loads the bundled Starter Pack with 15 to 20 entries and no sample attempts', () => {
    const entries = readStarterPack();

    expect(entries.length).toBeGreaterThanOrEqual(15);
    expect(entries.length).toBeLessThanOrEqual(20);
    expect(entries[0]).toEqual({
      word: 'SLATE',
      clueNote: 'Common 5-letter opener and anagram hub',
      tag: 'anagram-family',
    });
    for (const entry of entries) {
      expect(Object.keys(entry)).toEqual(['word', 'clueNote', 'tag']);
      expect(entry.word).toMatch(/^[A-Z]{2,15}$/);
    }
  });
});
