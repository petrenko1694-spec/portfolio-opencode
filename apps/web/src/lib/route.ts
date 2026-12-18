export const views = ['solver', 'deck', 'practice', 'stats'] as const;

export type ViewName = (typeof views)[number];

export const navigation: ReadonlyArray<{ view: ViewName; label: string }> = [
  { view: 'solver', label: 'Solver' },
  { view: 'deck', label: 'Deck' },
  { view: 'practice', label: 'Practice' },
  { view: 'stats', label: 'Stats' },
];

export function parseViewHash(hash: string): ViewName {
  const view = hash.replace(/^#/, '');
  return views.includes(view as ViewName) ? (view as ViewName) : 'solver';
}
