import { expect, test, type Page } from '@playwright/test';

interface SavedPattern {
  id: number;
  word: string;
  length: number;
  clueNote: string | null;
  tag: string | null;
  createdAt: string;
  boxLevel: number;
  nextReviewAt: string;
}

interface SavedAttempt {
  id: number;
  attemptId: string;
  patternId: number;
  solved: boolean;
  solveTimeMs: number;
  mode: 'mask' | 'anagram';
  prompt: string;
  createdAt: string;
}

function apiUrl(page: Page, path: string) {
  return new URL(path, page.url()).toString();
}

async function getDeck(page: Page): Promise<SavedPattern[]> {
  const response = await page.request.get(apiUrl(page, '/api/patterns'));
  expect(response.status()).toBe(200);
  const body = (await response.json()) as { patterns: SavedPattern[] };
  return body.patterns;
}

// Restoring a snapshot recreates words, which drops ids, attempts and schedules. The suite runs
// after `npm run test:e2e` resets the test branch; refuse to replace a deck that already has
// attempt history or progressed Box Levels so a direct `playwright test` run cannot destroy it.
async function assertDeckHasNoHistory(page: Page) {
  const statsResponse = await page.request.get(apiUrl(page, '/api/stats'));
  expect(statsResponse.status()).toBe(200);
  const stats = (await statsResponse.json()) as { byLength: unknown[] };
  if (stats.byLength.length > 0) {
    throw new Error(
      'Deck has attempt history. Run `npm run test:e2e` so TEST_DATABASE_URL is reset first.',
    );
  }
  for (const pattern of await getDeck(page)) {
    if (pattern.boxLevel !== 1 || pattern.nextReviewAt !== pattern.createdAt) {
      throw new Error(
        'Deck has a progressed review schedule. Run `npm run test:e2e` so TEST_DATABASE_URL is reset first.',
      );
    }
  }
}

async function clearDeck(page: Page) {
  const response = await page.request.get(apiUrl(page, '/api/patterns'));
  const body = (await response.json()) as { patterns: Array<{ id: number }> };
  for (const { id } of body.patterns) {
    const deleted = await page.request.delete(apiUrl(page, `/api/patterns/${id}`));
    expect(deleted.status()).toBe(204);
  }
}

async function restoreDeck(page: Page, snapshot: SavedPattern[]) {
  await clearDeck(page);
  for (const pattern of snapshot) {
    const response = await page.request.post(apiUrl(page, '/api/patterns'), {
      data: { word: pattern.word, clueNote: pattern.clueNote, tag: pattern.tag },
    });
    expect(response.status()).toBe(201);
  }
}

async function createPattern(
  page: Page,
  input: { word: string; clueNote: string | null; tag: string | null },
): Promise<SavedPattern> {
  const response = await page.request.post(apiUrl(page, '/api/patterns'), { data: input });
  expect(response.status()).toBe(201);
  return ((await response.json()) as { pattern: SavedPattern }).pattern;
}

async function createAttempt(
  page: Page,
  input: {
    attemptId: string;
    patternId: number;
    solved: boolean;
    solveTimeMs: number;
    mode: 'mask' | 'anagram';
    prompt: string;
  },
): Promise<SavedAttempt> {
  const response = await page.request.post(apiUrl(page, '/api/attempts'), { data: input });
  expect(response.status()).toBe(201);
  return ((await response.json()) as { attempt: SavedAttempt }).attempt;
}

test('Stats shows charts, untagged note, Most-Missed and refetches on revisit', async ({ page }) => {
  await page.goto('/#stats');
  const snapshot = await getDeck(page);
  await assertDeckHasNoHistory(page);
  const suffix = Date.now().toString(36);

  try {
    await clearDeck(page);
    const qx = await createPattern(page, { word: 'QX', clueNote: null, tag: null });
    const qxz = await createPattern(page, { word: 'QXZ', clueNote: null, tag: 'alpha' });
    await createPattern(page, { word: 'QXZA', clueNote: null, tag: 'alpha' });

    await createAttempt(page, {
      attemptId: `stats-${suffix}-qx-1`,
      patternId: qx.id,
      solved: true,
      solveTimeMs: 1000,
      mode: 'mask',
      prompt: 'Q _',
    });
    await createAttempt(page, {
      attemptId: `stats-${suffix}-qxz-1`,
      patternId: qxz.id,
      solved: true,
      solveTimeMs: 2000,
      mode: 'mask',
      prompt: 'Q _ _',
    });
    const missedAttempt = await createAttempt(page, {
      attemptId: `stats-${suffix}-qxz-2`,
      patternId: qxz.id,
      solved: false,
      solveTimeMs: 500,
      mode: 'anagram',
      prompt: 'Z X Q',
    });

    let statsRequests = 0;
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (request.method() === 'GET' && url.pathname === '/api/stats') statsRequests += 1;
    });

    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Stats' })).toBeVisible();
    await expect(page.getByText('Loading stats…')).toHaveCount(0);

    const lengthTable = page.getByRole('table', {
      name: 'Accuracy and average solve time by word length',
    });
    const lengthRows = lengthTable.locator('tbody tr');
    await expect(lengthRows).toHaveCount(2);
    await expect(lengthRows.nth(0).getByRole('rowheader')).toHaveText('2');
    await expect(lengthRows.nth(0).locator('td')).toHaveText(['1', '1', '100%', '1.0 s']);
    await expect(lengthRows.nth(1).getByRole('rowheader')).toHaveText('3');
    await expect(lengthRows.nth(1).locator('td')).toHaveText(['2', '1', '50%', '2.0 s']);

    const tagTable = page.getByRole('table', {
      name: 'Accuracy and average solve time by Tag',
    });
    const tagRows = tagTable.locator('tbody tr');
    await expect(tagRows).toHaveCount(1);
    await expect(tagRows.nth(0).getByRole('rowheader')).toHaveText('alpha');
    await expect(tagRows.nth(0).locator('td')).toHaveText(['2', '1', '50%', '2.0 s']);

    await expect(
      page.getByText('Words without a Tag are not included in the Tag chart.'),
    ).toBeVisible();

    const mostMissed = page.getByRole('region', { name: 'Most-Missed Words' });
    const missedRow = mostMissed.getByRole('listitem');
    await expect(missedRow).toHaveCount(1);
    await expect(missedRow).toContainText('QXZ');
    await expect(missedRow).toContainText('Unsolved: 1');
    await expect(missedRow.locator('time')).toHaveText(missedAttempt.createdAt);
    await expect(missedRow.locator('time')).toHaveAttribute('datetime', missedAttempt.createdAt);
    expect(missedAttempt.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    await expect.poll(() => statsRequests).toBeGreaterThan(0);
    const requestsAfterOpen = statsRequests;

    await page.getByRole('link', { name: 'Deck' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Deck' })).toBeVisible();
    await expect(page.getByText('Loading your deck…')).toHaveCount(0);

    const requestsBeforeRevisit = statsRequests;
    const refetchResponse = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return response.request().method() === 'GET' && url.pathname === '/api/stats';
    });
    await page.getByRole('link', { name: 'Stats' }).click();
    await refetchResponse;
    await expect(page.getByRole('heading', { name: 'Accuracy by word length' })).toBeVisible();
    await expect.poll(() => statsRequests).toBeGreaterThan(requestsBeforeRevisit);
    expect(statsRequests).toBeGreaterThan(requestsAfterOpen);
  } finally {
    await restoreDeck(page, snapshot);
  }
});

test('Stats shows only the no-attempts empty state', async ({ page }) => {
  await page.goto('/#stats');
  const snapshot = await getDeck(page);
  await assertDeckHasNoHistory(page);

  try {
    await clearDeck(page);
    await createPattern(page, { word: 'QX', clueNote: null, tag: null });

    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Stats' })).toBeVisible();
    await expect(
      page.getByText('No attempts yet. Run a Practice Drill to see stats.'),
    ).toBeVisible();
    await expect(page.getByRole('table')).toHaveCount(0);
    await expect(page.locator('ul[aria-hidden="true"]')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Most-Missed Words' })).toHaveCount(0);
    await expect(page.getByText('No missed words yet.')).toHaveCount(0);
    await expect(
      page.getByText('Words without a Tag are not included in the Tag chart.'),
    ).toHaveCount(0);
  } finally {
    await restoreDeck(page, snapshot);
  }
});
