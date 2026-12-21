import { describe, expect, it } from 'vitest';
import type { ErrorCode } from './errors.ts';
import {
  validateNewAttempt,
  validateNewPattern,
  validatePatternId,
  validateSearchQuery,
  type ValidationResult,
} from './validation.ts';

function expectOk<T>(result: ValidationResult<T>): T {
  expect(result.ok).toBe(true);
  if (!result.ok) {
    throw new Error(`Expected success, got ${result.code}.`);
  }
  return result.value;
}

function expectFailure<T>(result: ValidationResult<T>, code: ErrorCode): void {
  expect(result.ok).toBe(false);
  if (result.ok) {
    throw new Error('Expected a validation failure.');
  }
  expect(result.code).toBe(code);
  expect(result.message.length).toBeGreaterThan(0);
}

describe('validateSearchQuery', () => {
  it('normalizes a mask and a letter pool to uppercase without whitespace', () => {
    expect(validateSearchQuery({ mask: ' _ a _ _ t ', letters: 'a e\tp\nl t' })).toEqual({
      ok: true,
      value: { mask: '_A__T', letters: 'AEPLT' },
    });
  });

  it('allows either field on its own and returns an empty string for the absent one', () => {
    expect(expectOk(validateSearchQuery({ mask: '_a__t' }))).toEqual({ mask: '_A__T', letters: '' });
    expect(expectOk(validateSearchQuery({ letters: 'aeplt' }))).toEqual({
      mask: '',
      letters: 'AEPLT',
    });
    expect(expectOk(validateSearchQuery({ mask: '   ', letters: 'A' }))).toEqual({
      mask: '',
      letters: 'A',
    });
  });

  it('removes every whitespace character, not only spaces', () => {
    expect(expectOk(validateSearchQuery({ mask: 'A\t_\nB\r\nC' }))).toEqual({
      mask: 'A_BC',
      letters: '',
    });
  });

  it('ignores unknown query parameters, even when they are arrays or objects', () => {
    const result = validateSearchQuery({
      mask: 'a',
      page: '2',
      foo: ['x', 'y'],
      bar: { baz: '1' },
    });

    expect(expectOk(result)).toEqual({ mask: 'A', letters: '' });
  });

  it('accepts a single-character mask or letter pool', () => {
    expect(expectOk(validateSearchQuery({ mask: '_' }))).toEqual({ mask: '_', letters: '' });
    expect(expectOk(validateSearchQuery({ letters: 'a' }))).toEqual({ mask: '', letters: 'A' });
  });

  it('accepts 15 letters or positions and rejects 16', () => {
    expect(expectOk(validateSearchQuery({ mask: '_'.repeat(15) })).mask).toBe('_'.repeat(15));
    expect(expectOk(validateSearchQuery({ letters: 'A'.repeat(15) })).letters).toBe('A'.repeat(15));
    expectFailure(validateSearchQuery({ mask: '_'.repeat(16) }), 'invalid_query');
    expectFailure(validateSearchQuery({ letters: 'A'.repeat(16) }), 'invalid_query');
  });

  it('counts positions after whitespace is removed', () => {
    const spacedMask = Array.from({ length: 15 }, () => '_').join(' ');
    expect(expectOk(validateSearchQuery({ mask: spacedMask })).mask).toBe('_'.repeat(15));
    expectFailure(validateSearchQuery({ mask: `${'_'.repeat(8)} ${'_'.repeat(8)}` }), 'invalid_query');
  });

  it('rejects both fields empty or whitespace-only', () => {
    expectFailure(validateSearchQuery({}), 'invalid_query');
    expectFailure(validateSearchQuery({ mask: '', letters: '' }), 'invalid_query');
    expectFailure(validateSearchQuery({ mask: '   ', letters: '\t\n' }), 'invalid_query');
    expectFailure(validateSearchQuery(undefined), 'invalid_query');
  });

  it('rejects non-string query values such as repeated parameters or objects', () => {
    expectFailure(validateSearchQuery({ mask: ['A', 'E'] }), 'invalid_query');
    expectFailure(validateSearchQuery({ letters: ['A', 'E'] }), 'invalid_query');
    expectFailure(validateSearchQuery({ mask: { value: 'A' } }), 'invalid_query');
    expectFailure(validateSearchQuery({ letters: 5 }), 'invalid_query');
    expectFailure(validateSearchQuery({ mask: null }), 'invalid_query');
    expectFailure(validateSearchQuery({ mask: 'a', letters: ['A', 'E'] }), 'invalid_query');
  });

  it('rejects characters outside ASCII letters and the mask wildcard', () => {
    expectFailure(validateSearchQuery({ mask: 'A1' }), 'invalid_query');
    expectFailure(validateSearchQuery({ mask: 'A-B' }), 'invalid_query');
    expectFailure(validateSearchQuery({ mask: 'É' }), 'invalid_query');
    expectFailure(validateSearchQuery({ mask: 'ß' }), 'invalid_query');
    expectFailure(validateSearchQuery({ letters: 'A_B' }), 'invalid_query');
    expectFailure(validateSearchQuery({ letters: 'A1' }), 'invalid_query');
    expectFailure(validateSearchQuery({ letters: 'é' }), 'invalid_query');
    expectFailure(validateSearchQuery({ letters: 'ß' }), 'invalid_query');
  });

  it('checks characters before length', () => {
    const maskResult = validateSearchQuery({ mask: `${'A'.repeat(15)}1` });
    expect(maskResult).toMatchObject({ ok: false, code: 'invalid_query' });
    if (!maskResult.ok) expect(maskResult.message).toContain('letters');

    const lengthResult = validateSearchQuery({ mask: 'A'.repeat(16) });
    expect(lengthResult).toMatchObject({ ok: false, code: 'invalid_query' });
    if (!lengthResult.ok) expect(lengthResult.message).toContain('15');
  });
});

describe('validatePatternId', () => {
  it('accepts only positive decimal strings without leading zeroes', () => {
    expect(validatePatternId('1')).toEqual({ ok: true, value: '1' });
    expect(validatePatternId('2147483648')).toEqual({ ok: true, value: '2147483648' });
    expect(validatePatternId('999999999999999999999999999999')).toEqual({
      ok: true,
      value: '999999999999999999999999999999',
    });
  });

  it('rejects zero, leading zeroes, signs, decimals, exponent notation, whitespace and non-strings', () => {
    const invalidValues = [
      '0',
      '01',
      '-1',
      '+1',
      '1.0',
      '1e2',
      ' 1',
      '1 ',
      '1\n',
      '',
      undefined,
      null,
      1,
    ];

    for (const value of invalidValues) {
      expectFailure(validatePatternId(value), 'invalid_request');
    }
  });
});

describe('validateNewPattern', () => {
  it('normalizes a word and stores missing optional fields as null', () => {
    expect(validateNewPattern({ word: '  slate ' })).toEqual({
      ok: true,
      value: { word: 'SLATE', clueNote: null, tag: null },
    });
  });

  it('trims the clue note and lowercases the tag', () => {
    expect(
      validateNewPattern({
        word: 'slate',
        clueNote: '  An anagram hub  ',
        tag: '  Anagram-Family ',
      }),
    ).toEqual({
      ok: true,
      value: { word: 'SLATE', clueNote: 'An anagram hub', tag: 'anagram-family' },
    });
  });

  it('treats missing, null and blank optional fields as null', () => {
    const expected = { ok: true, value: { word: 'AT', clueNote: null, tag: null } };

    expect(validateNewPattern({ word: 'AT' })).toEqual(expected);
    expect(validateNewPattern({ word: 'AT', clueNote: null, tag: null })).toEqual(expected);
    expect(validateNewPattern({ word: 'AT', clueNote: '  ', tag: '\t\n' })).toEqual(expected);
  });

  it('ignores unknown body fields and a client-supplied length', () => {
    const result = validateNewPattern({
      word: 'slate',
      length: 99,
      id: 7,
      createdAt: '2020-01-01T00:00:00Z',
      extra: true,
    });

    expect(expectOk(result)).toEqual({ word: 'SLATE', clueNote: null, tag: null });
  });

  it('rejects non-object bodies with invalid_request', () => {
    for (const body of [undefined, null, 'SLATE', 42, true, ['SLATE']]) {
      expectFailure(validateNewPattern(body), 'invalid_request');
    }
  });

  it('rejects a missing, non-string or malformed word with invalid_word', () => {
    const bodies: unknown[] = [
      {},
      { word: null },
      { word: 42 },
      { word: ['SLATE'] },
      { word: '' },
      { word: '   ' },
      { word: 'A' },
      { word: 'ABCDEFGHIJKLMNOP' },
      { word: 'S LATE' },
      { word: 'SLATE1' },
      { word: 'SL-ATE' },
      { word: 'ÉTÉ' },
    ];

    for (const body of bodies) {
      expectFailure(validateNewPattern(body), 'invalid_word');
    }
  });

  it('accepts words of 2 and 15 letters', () => {
    expect(expectOk(validateNewPattern({ word: 'at' })).word).toBe('AT');
    expect(expectOk(validateNewPattern({ word: 'abcdefghijklmno' })).word).toBe('ABCDEFGHIJKLMNO');
  });

  it('rejects a non-string clue note or one longer than 280 characters after trimming', () => {
    expectFailure(validateNewPattern({ word: 'AT', clueNote: 42 }), 'invalid_clue_note');
    expectFailure(validateNewPattern({ word: 'AT', clueNote: false }), 'invalid_clue_note');
    expectFailure(validateNewPattern({ word: 'AT', clueNote: { text: 'x' } }), 'invalid_clue_note');
    expectFailure(validateNewPattern({ word: 'AT', clueNote: 'x'.repeat(281) }), 'invalid_clue_note');
    expectFailure(
      validateNewPattern({ word: 'AT', clueNote: `  ${'x'.repeat(281)}  ` }),
      'invalid_clue_note',
    );
  });

  it('accepts a clue note of exactly 280 characters after trimming', () => {
    const clueNote = 'x'.repeat(280);

    expect(expectOk(validateNewPattern({ word: 'AT', clueNote: `  ${clueNote}  ` })).clueNote).toBe(
      clueNote,
    );
  });

  it('rejects a non-string tag and malformed tags', () => {
    const tags: unknown[] = [
      42,
      true,
      ['tag'],
      '-leading',
      'trailing-',
      'double--hyphen',
      'a'.repeat(31),
      'has space',
      'under_score',
      'dot.tag',
    ];

    for (const tag of tags) {
      expectFailure(validateNewPattern({ word: 'AT', tag }), 'invalid_tag');
    }
  });

  it('accepts tags of 1 to 30 letters, digits and single hyphens', () => {
    expect(expectOk(validateNewPattern({ word: 'AT', tag: 'A' })).tag).toBe('a');
    expect(expectOk(validateNewPattern({ word: 'AT', tag: 'crosswordese' })).tag).toBe(
      'crosswordese',
    );
    expect(expectOk(validateNewPattern({ word: 'AT', tag: 'Vowel-Heavy-2' })).tag).toBe(
      'vowel-heavy-2',
    );
    expect(expectOk(validateNewPattern({ word: 'AT', tag: '123' })).tag).toBe('123');
    expect(expectOk(validateNewPattern({ word: 'AT', tag: 'a'.repeat(30) })).tag).toBe(
      'a'.repeat(30),
    );
  });

  it('reports the first failing field in order: word, then clueNote, then tag', () => {
    expectFailure(
      validateNewPattern({ word: 'A', clueNote: 42, tag: 42 }),
      'invalid_word',
    );
    expectFailure(
      validateNewPattern({ word: 'AT', clueNote: 'x'.repeat(281), tag: 'BAD TAG' }),
      'invalid_clue_note',
    );
    expectFailure(validateNewPattern({ word: 'AT', clueNote: null, tag: 'BAD TAG' }), 'invalid_tag');
  });
});

describe('validateNewAttempt', () => {
  const validAttempt = {
    attemptId: 'Attempt-1',
    patternId: 7,
    solved: false,
    solveTimeMs: 0,
    mode: 'mask',
    prompt: '  S _ A _ E  ',
  };

  it('returns all attempt fields and stores prompt verbatim, ignoring unknown fields', () => {
    expect(
      validateNewAttempt({
        ...validAttempt,
        id: 99,
        createdAt: '2020-01-01T00:00:00.000Z',
        extra: true,
      }),
    ).toEqual({ ok: true, value: validAttempt });
  });

  it('accepts both Drill Modes and both solved booleans', () => {
    expect(expectOk(validateNewAttempt({ ...validAttempt, mode: 'anagram', solved: true }))).toMatchObject(
      { mode: 'anagram', solved: true },
    );
    expect(expectOk(validateNewAttempt({ ...validAttempt, mode: 'mask', solved: false }))).toMatchObject(
      { mode: 'mask', solved: false },
    );
  });

  it('rejects non-object bodies with invalid_request', () => {
    for (const body of [undefined, null, 'SLATE', 42, true, false, ['attempt']]) {
      expectFailure(validateNewAttempt(body), 'invalid_request');
    }
  });

  it('accepts attemptIds of 1 to 64 letters, digits and hyphens', () => {
    expect(expectOk(validateNewAttempt({ ...validAttempt, attemptId: 'a' })).attemptId).toBe('a');
    const longest = `A${'b-9'.repeat(21)}`;
    expect(longest).toHaveLength(64);
    expect(expectOk(validateNewAttempt({ ...validAttempt, attemptId: longest })).attemptId).toBe(
      longest,
    );
    expect(
      expectOk(validateNewAttempt({ ...validAttempt, attemptId: 'abc-123-XYZ' })).attemptId,
    ).toBe('abc-123-XYZ');
  });

  it('rejects missing, non-string, overlong or malformed attemptIds with invalid_attempt', () => {
    const invalidIds: unknown[] = [
      undefined,
      null,
      42,
      true,
      ['abc'],
      '',
      'a'.repeat(65),
      'has space',
      'under_score',
      'dot.id',
      'slash/id',
      'é',
      'abc\n',
      '\nabc',
      'abc ',
    ];

    for (const attemptId of invalidIds) {
      expectFailure(validateNewAttempt({ ...validAttempt, attemptId }), 'invalid_attempt');
    }
  });

  it('accepts positive integer patternIds, including values above int4, and rejects others', () => {
    expect(expectOk(validateNewAttempt({ ...validAttempt, patternId: 1 })).patternId).toBe(1);
    expect(
      expectOk(validateNewAttempt({ ...validAttempt, patternId: 2147483648 })).patternId,
    ).toBe(2147483648);

    const invalidIds: unknown[] = [undefined, null, 0, -1, 1.5, NaN, Infinity, '1', true];
    for (const patternId of invalidIds) {
      expectFailure(validateNewAttempt({ ...validAttempt, patternId }), 'invalid_attempt');
    }
  });

  it('requires solved to be a boolean', () => {
    for (const solved of [undefined, null, 1, 0, 'true', 'false']) {
      expectFailure(validateNewAttempt({ ...validAttempt, solved }), 'invalid_attempt');
    }
  });

  it('accepts solveTimeMs from 0 through 600000 and rejects other values', () => {
    expect(expectOk(validateNewAttempt({ ...validAttempt, solveTimeMs: 0 })).solveTimeMs).toBe(0);
    expect(
      expectOk(validateNewAttempt({ ...validAttempt, solveTimeMs: 600000 })).solveTimeMs,
    ).toBe(600000);

    for (const solveTimeMs of [-1, 600001, 1.5, NaN, Infinity, '10', null, undefined]) {
      expectFailure(validateNewAttempt({ ...validAttempt, solveTimeMs }), 'invalid_attempt');
    }
  });

  it('requires mode to be mask or anagram', () => {
    for (const mode of [undefined, null, '', 'MASK', 'other', 1]) {
      expectFailure(validateNewAttempt({ ...validAttempt, mode }), 'invalid_attempt');
    }
  });

  it('requires a non-blank prompt of at most 60 characters and preserves it verbatim', () => {
    const longest = 'x'.repeat(60);
    expect(expectOk(validateNewAttempt({ ...validAttempt, prompt: longest })).prompt).toBe(longest);
    expect(
      expectOk(validateNewAttempt({ ...validAttempt, prompt: '  S _ A _ E  ' })).prompt,
    ).toBe('  S _ A _ E  ');

    for (const prompt of [undefined, null, 42, '', '   ', '\t\n', 'x'.repeat(61)]) {
      expectFailure(validateNewAttempt({ ...validAttempt, prompt }), 'invalid_attempt');
    }
  });

  it('returns invalid_attempt for missing fields in an otherwise valid object', () => {
    expectFailure(validateNewAttempt({}), 'invalid_attempt');
    expectFailure(
      validateNewAttempt({ ...validAttempt, attemptId: undefined }),
      'invalid_attempt',
    );
  });

  it('returns invalid_attempt when one or more fields fail validation', () => {
    const bodies: Array<Record<string, unknown>> = [
      { attemptId: 42, patternId: 0, solved: 'yes', solveTimeMs: -1, mode: 'other', prompt: '' },
      { ...validAttempt, attemptId: 42 },
      { ...validAttempt, patternId: 0 },
      { ...validAttempt, solved: 'yes' },
      { ...validAttempt, solveTimeMs: -1 },
      { ...validAttempt, mode: 'other' },
      { ...validAttempt, prompt: '' },
    ];

    for (const body of bodies) {
      expectFailure(validateNewAttempt(body), 'invalid_attempt');
    }
  });
});
