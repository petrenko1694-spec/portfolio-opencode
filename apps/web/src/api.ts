export interface VersionInfo {
  name: string;
  version: string;
}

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

export interface SearchQuery {
  mask: string;
  letters: string;
}

export interface SearchResponse {
  words: string[];
  truncated: boolean;
}

export interface PatternsResponse {
  patterns: WordPattern[];
}

export interface SavePatternInput {
  word: string;
  clueNote: string | null;
  tag: string | null;
}

export interface SavePatternResponse {
  pattern: WordPattern;
}

export interface TopUpResponse {
  added: WordPattern[];
}

export interface DueQueueResponse {
  patterns: WordPattern[];
  dueCount: number;
}

export type DrillMode = 'mask' | 'anagram';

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

export interface AttemptInput {
  attemptId: string;
  patternId: number;
  solved: boolean;
  solveTimeMs: number;
  mode: DrillMode;
  prompt: string;
}

export interface SaveAttemptResponse {
  attempt: SolveAttempt;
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

export interface StatsResponse {
  byLength: LengthStatsGroup[];
  byTag: TagStatsGroup[];
  mostMissed: MostMissedWord[];
  untaggedWords: number;
}

interface ApiErrorResponse {
  error?: {
    code?: unknown;
    message?: unknown;
  };
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  let body: unknown;

  if (response.status !== 204) {
    try {
      body = await response.json();
    } catch {
      body = undefined;
    }
  }

  if (!response.ok) {
    const errorBody = body as ApiErrorResponse | undefined;
    const code = errorBody?.error?.code;
    const message = errorBody?.error?.message;

    throw new ApiError(
      response.status,
      typeof code === 'string' ? code : 'request_failed',
      typeof message === 'string' ? message : `Request failed with status ${response.status}.`,
    );
  }

  return body as T;
}

export function fetchVersion(signal?: AbortSignal): Promise<VersionInfo> {
  return request<VersionInfo>('/api/version', { signal });
}

export function searchWords(query: SearchQuery, signal?: AbortSignal): Promise<SearchResponse> {
  const params = new URLSearchParams();
  if (query.mask) params.set('mask', query.mask);
  if (query.letters) params.set('letters', query.letters);

  return request<SearchResponse>(`/api/search?${params.toString()}`, { signal });
}

export function fetchPatterns(signal?: AbortSignal): Promise<PatternsResponse> {
  return request<PatternsResponse>('/api/patterns', { signal });
}

export function savePattern(input: SavePatternInput): Promise<SavePatternResponse> {
  return request<SavePatternResponse>('/api/patterns', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
}

export function deletePattern(id: number): Promise<void> {
  return request<void>(`/api/patterns/${id}`, { method: 'DELETE' });
}

export function topUpDrill(signal?: AbortSignal): Promise<TopUpResponse> {
  return request<TopUpResponse>('/api/drill/top-up', { method: 'POST', signal });
}

export function fetchDueQueue(signal?: AbortSignal): Promise<DueQueueResponse> {
  return request<DueQueueResponse>('/api/drill/due', { signal });
}

export function saveAttempt(input: AttemptInput): Promise<SaveAttemptResponse> {
  return request<SaveAttemptResponse>('/api/attempts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
}

export function fetchStats(signal?: AbortSignal): Promise<StatsResponse> {
  return request<StatsResponse>('/api/stats', { signal });
}
