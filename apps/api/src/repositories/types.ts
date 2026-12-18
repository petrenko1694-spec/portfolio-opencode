// The WordPattern returned by the API. `length` is derived from `word` and never stored.
export interface WordPattern {
  id: number;
  word: string;
  length: number;
  clueNote: string | null;
  tag: string | null;
  createdAt: string;
}

// A validated WordPattern ready to be saved; the server generates `id` and `createdAt`.
export interface NewWordPattern {
  word: string;
  clueNote: string | null;
  tag: string | null;
}

// All database access goes through this interface, so routes can be tested with a fake.
export interface Repository {
  listPatterns(): Promise<WordPattern[]>;
  createPattern(input: NewWordPattern): Promise<WordPattern | null>;
  deletePattern(id: string): Promise<boolean>;
}
