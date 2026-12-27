import { expect, test, type Page, type Route } from '@playwright/test';

interface SavedPattern {
  word: string;
  clueNote: string | null;
  tag: string | null;
  boxLevel: number;
  nextReviewAt: string;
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

async function failWithInternalError(route: Route) {
  await route.fulfill({
    status: 500,
    contentType: 'application/json',
    body: JSON.stringify({ error: { code: 'internal_error', message: 'Simulated failure.' } }),
  });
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
    const response = await page.request.post(apiUrl(page, '/api/patterns'), { data: pattern });
    expect(response.status()).toBe(201);
  }
}

async function installWords(page: Page, words: string[]) {
  await clearDeck(page);
  for (const word of words) {
    const response = await page.request.post(apiUrl(page, '/api/patterns'), {
      data: { word, clueNote: null, tag: null },
    });
    expect(response.status()).toBe(201);
  }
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

const isoUtc = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

async function answerFiveQuestions(
  page: Page,
  wordsByLength: Map<number, string>,
): Promise<SavedAttempt[]> {
  const attempts: SavedAttempt[] = [];

  for (let index = 0; index < 5; index += 1) {
    await expect(page.getByRole('heading', { name: `Question ${index + 1} of 5` })).toBeVisible();
    const prompt = await page
      .locator('section[aria-labelledby="practice-question-heading"] > p')
      .nth(1)
      .innerText();
    const length = prompt.trim().split(/\s+/).length;
    const answer = wordsByLength.get(length);
    expect(answer).toBeDefined();

    const attemptResponse = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname === '/api/attempts' && response.request().method() === 'POST';
    });
    await page.getByRole('textbox', { name: 'Your answer' }).fill(answer!);
    await page.getByRole('button', { name: 'Submit answer' }).click();
    const response = await attemptResponse;
    expect(response.status()).toBe(201);
    const body = (await response.json()) as { attempt: SavedAttempt };
    expect(body.attempt).toMatchObject({
      id: expect.any(Number),
      attemptId: expect.stringMatching(/^[A-Za-z0-9-]+$/),
      patternId: expect.any(Number),
      solved: true,
      prompt: prompt.trim(),
      createdAt: expect.stringMatching(isoUtc),
    });
    expect(body.attempt.solveTimeMs).toBeGreaterThanOrEqual(0);
    expect(body.attempt.solveTimeMs).toBeLessThanOrEqual(600000);
    expect(['mask', 'anagram']).toContain(body.attempt.mode);
    attempts.push(body.attempt);

    if (index < 4) {
      await page.getByRole('button', { name: 'Next' }).click();
    }
  }

  return attempts;
}

test('Practice tops up a short deck, loses the temporary session on reload, and retains added words', async ({
  page,
}) => {
  await page.goto('/#practice');
  const snapshot = await getDeck(page);
  await assertDeckHasNoHistory(page);

  try {
    await clearDeck(page);
    const requests: string[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.pathname.startsWith('/api/')) {
        requests.push(`${request.method()} ${url.pathname}`);
      }
    });

    await page.reload();
    await expect(page.getByRole('button', { name: 'Start Practice Drill' })).toBeEnabled();
    await page.getByRole('radio', { name: 'Free Practice' }).check();
    requests.length = 0;
    await page.getByRole('button', { name: 'Start Practice Drill' }).click();
    await expect(page.getByRole('heading', { name: 'Question 1 of 5' })).toBeVisible();
    expect(requests).toEqual([
      'GET /api/patterns',
      'POST /api/drill/top-up',
      'GET /api/patterns',
    ]);

    await page.reload();
    await expect(page.getByRole('button', { name: 'Start Practice Drill' })).toBeVisible();
    await page.getByRole('link', { name: 'Deck' }).click();
    await expect(page.getByRole('listitem')).toHaveCount(5);
  } finally {
    await restoreDeck(page, snapshot);
  }
});

test('Practice records five answers, summarizes, can restart, and returns to the Deck', async ({ page }) => {
  await page.goto('/#practice');
  const snapshot = await getDeck(page);
  await assertDeckHasNoHistory(page);
  const words = ['QX', 'QXZ', 'QXZA', 'QXZAB', 'QXZABC'];
  const wordsByLength = new Map(words.map((word) => [word.length, word]));

  try {
    await installWords(page, words);
    const requests: string[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.pathname.startsWith('/api/')) {
        requests.push(`${request.method()} ${url.pathname}`);
      }
    });

    await page.reload();
    await expect(page.getByRole('button', { name: 'Start Practice Drill' })).toBeEnabled();
    await page.getByRole('radio', { name: 'Free Practice' }).check();
    requests.length = 0;
    await page.getByRole('button', { name: 'Start Practice Drill' }).click();
    await expect(page.getByRole('heading', { name: 'Question 1 of 5' })).toBeVisible();
    expect(requests).toEqual(['GET /api/patterns']);

    const recordedAttempts = await answerFiveQuestions(page, wordsByLength);
    expect(recordedAttempts).toHaveLength(5);
    const replay = await page.request.post(apiUrl(page, '/api/attempts'), {
      data: {
        attemptId: recordedAttempts[0]!.attemptId,
        patternId: 999999,
        solved: false,
        solveTimeMs: 12,
        mode: recordedAttempts[0]!.mode === 'mask' ? 'anagram' : 'mask',
        prompt: 'X Y',
      },
    });
    expect(replay.status()).toBe(200);
    expect(await replay.json()).toEqual({ attempt: recordedAttempts[0] });
    await expect(page.getByRole('status')).toContainText('You got 5 of 5 correct.');
    await expect(page.getByRole('button', { name: 'Next' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Back to Deck' })).toHaveAttribute('href', '#deck');

    await page.getByRole('link', { name: 'Back to Deck' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Deck' })).toBeVisible();
    await expect(page.getByRole('listitem')).toHaveCount(5);

    await page.getByRole('link', { name: 'Practice' }).click();
    await expect(page.getByRole('button', { name: 'Start Practice Drill' })).toBeEnabled();
    await page.getByRole('radio', { name: 'Free Practice' }).check();
    await page.getByRole('button', { name: 'Start Practice Drill' }).click();
    await expect(page.getByRole('heading', { name: 'Question 1 of 5' })).toBeVisible();
    await answerFiveQuestions(page, wordsByLength);
    await expect(page.getByRole('status')).toContainText('You got 5 of 5 correct.');

    const beforeRestart = requests.filter((request) => request === 'GET /api/patterns').length;
    await page.getByRole('button', { name: 'Practice again' }).click();
    await expect(page.getByRole('heading', { name: 'Question 1 of 5' })).toBeVisible();
    expect(requests.filter((request) => request === 'GET /api/patterns')).toHaveLength(beforeRestart + 1);
    expect(requests.filter((request) => request === 'POST /api/drill/top-up')).toHaveLength(0);
    await page.getByRole('link', { name: 'Leave drill' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Deck' })).toBeVisible();
  } finally {
    await restoreDeck(page, snapshot);
  }
});

test('Free Practice preparation failures show alerts and Retry restarts from the deck', async ({
  page,
}) => {
  await page.goto('/#practice');
  const snapshot = await getDeck(page);
  await assertDeckHasNoHistory(page);

  try {
    await clearDeck(page);
    await page.reload();
    await expect(page.getByRole('radio', { name: 'Free Practice' })).toBeChecked();
    await expect(page.getByRole('radio', { name: 'Due Queue' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Start Practice Drill' })).toBeEnabled();

    const requests: string[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.pathname.startsWith('/api/')) {
        requests.push(`${request.method()} ${url.pathname}`);
      }
    });

    await page.route('**/api/patterns', failWithInternalError);
    requests.length = 0;
    await page.getByRole('button', { name: 'Start Practice Drill' }).click();
    const deckAlert = page.getByRole('alert').filter({ hasText: 'Could not load the deck.' });
    await expect(deckAlert).toBeVisible();
    await expect(page.getByRole('heading', { name: /Question/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Start Practice Drill' })).toBeVisible();
    expect(requests).toEqual(['GET /api/patterns']);
    await page.unroute('**/api/patterns');

    await page.route('**/api/drill/top-up', failWithInternalError);
    requests.length = 0;
    await deckAlert.getByRole('button', { name: 'Retry' }).click();
    const topUpAlert = page.getByRole('alert').filter({
      hasText: 'Could not add Starter Pack words.',
    });
    await expect(topUpAlert).toBeVisible();
    await expect(page.getByRole('heading', { name: /Question/ })).toHaveCount(0);
    expect(requests).toEqual(['GET /api/patterns', 'POST /api/drill/top-up']);
    await page.unroute('**/api/drill/top-up');

    requests.length = 0;
    await topUpAlert.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByRole('heading', { name: 'Question 1 of 5' })).toBeVisible();
    expect(requests).toEqual([
      'GET /api/patterns',
      'POST /api/drill/top-up',
      'GET /api/patterns',
    ]);
    await expect(page.getByRole('alert')).toHaveCount(0);
  } finally {
    await restoreDeck(page, snapshot);
  }
});
