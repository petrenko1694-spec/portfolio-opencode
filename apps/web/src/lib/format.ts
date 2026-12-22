export function wholePercent(accuracy: number): number {
  return Math.round(accuracy * 100 + 1e-9);
}

export function formatPercent(accuracy: number): string {
  return `${wholePercent(accuracy)}%`;
}

export function formatSeconds(ms: number | null): string {
  return ms === null ? '—' : `${(ms / 1000).toFixed(1)} s`;
}
