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

  it('rejects entries that are not objects or have invalid words', () => {
    const entries = [
      null,
      'SLATE',
      {},
      { word: 42 },
      { word: 'A' },
      { word: 'SL ATE' },
      { word: 'SL4TE' },
      { word: 'ABCDEFGHIJKLMNOP' },
    ];

    for (const entry of entries) {
      expect(() =>
        parseStarterPack(JSON.stringify({ deck: { words: [{ word: 'SLATE' }, entry] } })),
      ).toThrow(/entry 2/);
    }
  });

  it('rejects an invalid clueNote', () => {
    const tooLong = 'x'.repeat(281);
    const entries = [
      { word: 'SLATE', clueNote: 42 },
      { word: 'SLATE', clueNote: tooLong },
      { word: 'SLATE', clueNote: `  ${'x'.repeat(281)}  ` },
    ];

    for (const entry of entries) {
      expect(() => parseStarterPack(JSON.stringify({ deck: { words: [entry] } }))).toThrow(
        /entry 1.*invalid_clue_note/,
      );
    }

    expect(
      parseStarterPack(
        JSON.stringify({ deck: { words: [{ word: 'SLATE', clueNote: ` ${'x'.repeat(280)} ` }] } }),
      ),
    ).toEqual([{ word: 'SLATE', clueNote: 'x'.repeat(280), tag: null }]);
  });

  it('rejects an invalid tag', () => {
    const entries = [
      { word: 'SLATE', tag: 42 },
      { word: 'SLATE', tag: 'bad tag' },
      { word: 'SLATE', tag: 'bad--tag' },
      { word: 'SLATE', tag: '-bad' },
      { word: 'SLATE', tag: 'bad-' },
      { word: 'SLATE', tag: 'a'.repeat(31) },
    ];

    for (const entry of entries) {
      expect(() => parseStarterPack(JSON.stringify({ deck: { words: [entry] } }))).toThrow(
        /entry 1.*invalid_tag/,
      );
    }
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
    const seenWords = new Set<string>();
    for (const entry of entries) {
      expect(Object.keys(entry)).toEqual(['word', 'clueNote', 'tag']);
      expect(entry.word).toMatch(/^[A-Z]{2,15}$/);
      expect(seenWords.has(entry.word)).toBe(false);
      seenWords.add(entry.word);
      if (entry.clueNote !== null) {
        expect(entry.clueNote).toBe(entry.clueNote.trim());
        expect(entry.clueNote.length).toBeGreaterThanOrEqual(1);
        expect(entry.clueNote.length).toBeLessThanOrEqual(280);
      }
      if (entry.tag !== null) {
        expect(entry.tag).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
        expect(entry.tag.length).toBeLessThanOrEqual(30);
      }
    }
  });
});
