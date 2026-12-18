import { describe, expect, it } from 'vitest';
import { parseDictionaryWords, readDictionaryWords } from './dictionary.ts';

describe('parseDictionaryWords', () => {
  it('trims, uppercases and keeps only 2 to 15 ASCII letters', () => {
    const contents = [
      'slate',
      '  Able  ',
      'a',
      'TOOLONGWORDTOOLONG',
      'a1',
      'Café',
      'A_B',
      '',
      '   ',
    ].join('\n');

    expect(parseDictionaryWords(contents)).toEqual(['SLATE', 'ABLE']);
  });

  it('dedupes words that normalize to the same uppercase word', () => {
    expect(parseDictionaryWords('slate\nSLATE\nSlate\nable')).toEqual(['SLATE', 'ABLE']);
  });

  it('accepts words of exactly 2 and 15 letters', () => {
    const fifteen = 'ABCDEFGHIJKLMNO';

    expect(parseDictionaryWords(`at\n${fifteen}`)).toEqual(['AT', fifteen]);
  });

  it('keeps the file order and handles CRLF line endings', () => {
    expect(parseDictionaryWords('slate\r\nable')).toEqual(['SLATE', 'ABLE']);
  });

  it('returns an empty list for blank contents', () => {
    expect(parseDictionaryWords('')).toEqual([]);
  });
});

describe('readDictionaryWords', () => {
  it('loads the bundled 300-word list as unique uppercase words of 2 to 15 letters', () => {
    const words = readDictionaryWords();

    expect(words).toHaveLength(300);
    expect(new Set(words).size).toBe(words.length);
    for (const word of words) {
      expect(word).toMatch(/^[A-Z]{2,15}$/);
    }
  });

  it('includes words that the fixed test dictionary also uses', () => {
    const words = readDictionaryWords();

    expect(words).toContain('SLATE');
    expect(words).toContain('HABIT');
    expect(words).toContain('WAIST');
  });
});
