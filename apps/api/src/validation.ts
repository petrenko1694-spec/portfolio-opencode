import type { ErrorCode } from './errors.ts';
import type { DrillMode } from './repositories/types.ts';

// Every validator returns either the normalized value or the exact error to send.
export interface ValidationSuccess<T> {
  ok: true;
  value: T;
}

export interface ValidationFailure {
  ok: false;
  code: ErrorCode;
  message: string;
}

export type ValidationResult<T> = ValidationSuccess<T> | ValidationFailure;

export interface SearchQuery {
  mask: string;
  letters: string;
}

export interface NewPatternInput {
  word: string;
  clueNote: string | null;
  tag: string | null;
}

export interface NewAttemptInput {
  attemptId: string;
  patternId: number;
  solved: boolean;
  solveTimeMs: number;
  mode: DrillMode;
  prompt: string;
}

const MAX_SEARCH_INPUT_LENGTH = 15;
const MAX_CLUE_NOTE_LENGTH = 280;
const MAX_TAG_LENGTH = 30;
const MAX_ATTEMPT_ID_LENGTH = 64;
const MAX_SOLVE_TIME_MS = 600000;
const MAX_PROMPT_LENGTH = 60;

const WHITESPACE = /\s/g;
const MASK_CHARACTERS = /^[A-Za-z_]*$/;
const LETTER_POOL_CHARACTERS = /^[A-Za-z]*$/;
const WORD_CHARACTERS = /^[A-Za-z]{2,15}$/;
const TAG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PATTERN_ID = /^[1-9]\d*$/;
const ATTEMPT_ID = /^[A-Za-z0-9-]+$/;

function success<T>(value: T): ValidationSuccess<T> {
  return { ok: true, value };
}

function failure(code: ErrorCode, message: string): ValidationFailure {
  return { ok: false, code, message };
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readQueryPart(query: unknown, key: string): unknown {
  return isRecord(query) ? query[key] : undefined;
}

// Characters are checked before the length, and both on the whitespace-stripped input before
// it is uppercased, so a non-ASCII letter can never grow into valid ASCII letters.
function normalizeSearchPart(
  value: unknown,
  characters: RegExp,
  label: string,
  characterMessage: string,
): ValidationResult<string> {
  if (value === undefined) return success('');
  if (typeof value !== 'string') {
    return failure('invalid_query', `${label} must be a single string.`);
  }

  const compact = value.replace(WHITESPACE, '');
  if (!characters.test(compact)) {
    return failure('invalid_query', characterMessage);
  }
  if (compact.length > MAX_SEARCH_INPUT_LENGTH) {
    return failure('invalid_query', 'Use at most 15 letters or positions.');
  }

  return success(compact.toUpperCase());
}

// `mask` and `letters` may each be absent or blank; unknown query parameters are ignored.
// A 1-character mask or pool is valid, and both fields blank is invalid.
export function validateSearchQuery(query: unknown): ValidationResult<SearchQuery> {
  const mask = normalizeSearchPart(
    readQueryPart(query, 'mask'),
    MASK_CHARACTERS,
    'Mask',
    'A mask may contain only letters and "_".',
  );
  if (!mask.ok) return mask;

  const letters = normalizeSearchPart(
    readQueryPart(query, 'letters'),
    LETTER_POOL_CHARACTERS,
    'Letter pool',
    'A letter pool may contain only letters.',
  );
  if (!letters.ok) return letters;

  if (mask.value === '' && letters.value === '') {
    return failure('invalid_query', 'Enter a mask, a letter pool, or both.');
  }

  return success({ mask: mask.value, letters: letters.value });
}

function normalizeWord(value: unknown): ValidationResult<string> {
  if (typeof value !== 'string') {
    return failure('invalid_word', 'A word is required.');
  }

  const trimmed = value.trim();
  if (!WORD_CHARACTERS.test(trimmed)) {
    return failure('invalid_word', 'Use 2–15 letters.');
  }

  return success(trimmed.toUpperCase());
}

function normalizeClueNote(value: unknown): ValidationResult<string | null> {
  if (value === undefined || value === null) return success(null);
  if (typeof value !== 'string') {
    return failure('invalid_clue_note', 'A clue note must be a string.');
  }

  const trimmed = value.trim();
  if (trimmed === '') return success(null);
  if (trimmed.length > MAX_CLUE_NOTE_LENGTH) {
    return failure('invalid_clue_note', 'Use at most 280 characters.');
  }

  return success(trimmed);
}

function normalizeTag(value: unknown): ValidationResult<string | null> {
  if (value === undefined || value === null) return success(null);
  if (typeof value !== 'string') {
    return failure('invalid_tag', 'A tag must be a string.');
  }

  const trimmed = value.trim();
  if (trimmed === '') return success(null);

  const tag = trimmed.toLowerCase();
  if (tag.length > MAX_TAG_LENGTH || !TAG_PATTERN.test(tag)) {
    return failure('invalid_tag', 'Use 1–30 lowercase letters, digits or single hyphens.');
  }

  return success(tag);
}

// A path id stays a decimal string so even values beyond JavaScript's safe integer range
// can be passed to Postgres and treated as a missing int4 row instead of being rounded.
export function validatePatternId(value: unknown): ValidationResult<string> {
  if (
    typeof value !== 'string' ||
    !PATTERN_ID.test(value) ||
    PATTERN_ID.exec(value)?.[0] !== value
  ) {
    return failure('invalid_request', 'Pattern id must be a positive decimal integer.');
  }

  return success(value);
}

// Checks word, then clueNote, then tag; the first failure decides the error code.
// Unknown body fields and a client-supplied `length` are ignored.
export function validateNewPattern(body: unknown): ValidationResult<NewPatternInput> {
  if (!isRecord(body)) {
    return failure('invalid_request', 'Request body must be a JSON object.');
  }

  const word = normalizeWord(body.word);
  if (!word.ok) return word;

  const clueNote = normalizeClueNote(body.clueNote);
  if (!clueNote.ok) return clueNote;

  const tag = normalizeTag(body.tag);
  if (!tag.ok) return tag;

  return success({ word: word.value, clueNote: clueNote.value, tag: tag.value });
}

function normalizeAttemptId(value: unknown): ValidationResult<string> {
  if (typeof value !== 'string') {
    return failure('invalid_attempt', 'An attemptId is required.');
  }

  // Check the full match too: `$` alone also matches before a trailing newline.
  const match = ATTEMPT_ID.exec(value);
  if (
    value.length < 1 ||
    value.length > MAX_ATTEMPT_ID_LENGTH ||
    !match ||
    match[0] !== value
  ) {
    return failure('invalid_attempt', 'Use 1–64 letters, digits or hyphens.');
  }

  return success(value);
}

function normalizeAttemptPatternId(value: unknown): ValidationResult<number> {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    return failure('invalid_attempt', 'Pattern id must be a positive integer.');
  }

  return success(value);
}

function normalizeSolved(value: unknown): ValidationResult<boolean> {
  if (typeof value !== 'boolean') {
    return failure('invalid_attempt', 'Solved must be true or false.');
  }

  return success(value);
}

function normalizeSolveTimeMs(value: unknown): ValidationResult<number> {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < 0 ||
    value > MAX_SOLVE_TIME_MS
  ) {
    return failure('invalid_attempt', 'Solve time must be an integer from 0 through 600000.');
  }

  return success(value);
}

function normalizeDrillMode(value: unknown): ValidationResult<DrillMode> {
  if (value !== 'mask' && value !== 'anagram') {
    return failure('invalid_attempt', 'Mode must be "mask" or "anagram".');
  }

  return success(value);
}

function normalizePrompt(value: unknown): ValidationResult<string> {
  if (typeof value !== 'string' || value.trim() === '' || value.length > MAX_PROMPT_LENGTH) {
    return failure('invalid_attempt', 'Prompt must be non-blank and at most 60 characters.');
  }

  return success(value);
}

// Checks attemptId, then patternId, solved, solveTimeMs, mode and prompt; the first failure
// decides the error code. Unknown body fields, client ids and timestamps are ignored.
export function validateNewAttempt(body: unknown): ValidationResult<NewAttemptInput> {
  if (!isRecord(body)) {
    return failure('invalid_request', 'Request body must be a JSON object.');
  }

  const attemptId = normalizeAttemptId(body.attemptId);
  if (!attemptId.ok) return attemptId;

  const patternId = normalizeAttemptPatternId(body.patternId);
  if (!patternId.ok) return patternId;

  const solved = normalizeSolved(body.solved);
  if (!solved.ok) return solved;

  const solveTimeMs = normalizeSolveTimeMs(body.solveTimeMs);
  if (!solveTimeMs.ok) return solveTimeMs;

  const mode = normalizeDrillMode(body.mode);
  if (!mode.ok) return mode;

  const prompt = normalizePrompt(body.prompt);
  if (!prompt.ok) return prompt;

  return success({
    attemptId: attemptId.value,
    patternId: patternId.value,
    solved: solved.value,
    solveTimeMs: solveTimeMs.value,
    mode: mode.value,
    prompt: prompt.value,
  });
}
