// The WordPattern returned by the API. `length` is derived from `word` and never stored.
export interface WordPattern {
  id: number;
  word: string;
  length: number;
  clueNote: string | null;
  tag: string | null;
  createdAt: string;
  boxLevel: number;
  nextReviewAt: string;
}

// Up to 10 due WordPatterns plus the total number of saved due words.
export interface DueQueue {
  patterns: WordPattern[];
  dueCount: number;
}

// A validated WordPattern ready to be saved; the server generates `id` and `createdAt`.
export interface NewWordPattern {
  word: string;
  clueNote: string | null;
  tag: string | null;
}

export interface StarterPackWord {
  word: string;
  clueNote: string | null;
  tag: string | null;
}

export type DrillMode = 'mask' | 'anagram';

// The SolveAttempt returned by the API.
export interface SolveAttempt {
  id: number;
  attemptId: string;
  patternId: number;
  solved: boolean;
  solveTimeMs: number;
  mode: DrillMode;
  prompt: string;
  createdAt: string;
}

// A validated SolveAttempt ready to be saved; the server generates `id` and `createdAt`.
export interface NewSolveAttempt {
  attemptId: string;
  patternId: number;
  solved: boolean;
  solveTimeMs: number;
  mode: DrillMode;
  prompt: string;
}

export interface CreateAttemptResult {
  attempt: SolveAttempt;
  created: boolean;
}

export interface StatsGroup {
  attempts: number;
  solved: number;
  accuracy: number;
  averageSolveTimeMs: number | null;
}

export interface LengthStatsGroup extends StatsGroup {
  length: number;
}

export interface TagStatsGroup extends StatsGroup {
  tag: string;
}

export interface MostMissedWord {
  patternId: number;
  word: string;
  unsolvedCount: number;
  lastAttemptAt: string;
}

export interface Stats {
  byLength: LengthStatsGroup[];
  byTag: TagStatsGroup[];
  mostMissed: MostMissedWord[];
  untaggedWords: number;
}

export interface PatternsRepository {
  listPatterns(): Promise<WordPattern[]>;
  createPattern(input: NewWordPattern): Promise<WordPattern | null>;
  deletePattern(id: string): Promise<boolean>;
  topUpDeck(): Promise<WordPattern[]>;
  getDueQueue(): Promise<DueQueue>;
}

export interface AttemptsRepository {
  // Returns null when a new attempt's pattern does not exist.
  createAttempt(input: NewSolveAttempt): Promise<CreateAttemptResult | null>;
}

export interface StatsRepository {
  getStats(): Promise<Stats>;
}

// All database access goes through this interface, so routes can be tested with a fake.
export interface Repository extends PatternsRepository, AttemptsRepository, StatsRepository {}
