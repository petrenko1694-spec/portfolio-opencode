import { expect, test, type Page, type Route } from '@playwright/test';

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

interface PatternInput {
  word: string;
  clueNote: string | null;
  tag: string | null;
}

const DAY_MS = 86_400_000;
const isoUtc = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const words = ['QX', 'QXA', 'QXAB', 'QXABC', 'QXABCD'];
const wordsByLength = new Map(words.map((word) => [word.length, word]));

function apiUrl(page: Page, path: string) {
  return new URL(path, page.url()).toString();
}

async function getDeck(page: Page): Promise<SavedPattern[]> {
  const response = await page.request.get(apiUrl(page, '/api/patterns'));
  expect(response.status()).toBe(200);
  return ((await response.json()) as { patterns: SavedPattern[] }).patterns;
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
  const patterns = await getDeck(page);
  for (const { id } of patterns) {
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

async function createPattern(page: Page, input: PatternInput): Promise<SavedPattern> {
  const response = await page.request.post(apiUrl(page, '/api/patterns'), { data: input });
  expect(response.status()).toBe(201);
  return ((await response.json()) as { pattern: SavedPattern }).pattern;
}

async function installWords(page: Page, list: string[]): Promise<SavedPattern[]> {
  await clearDeck(page);
  const installed: SavedPattern[] = [];
  for (const word of list) {
    installed.push(await createPattern(page, { word, clueNote: null, tag: null }));
  }
  return installed;
}

async function failWithInternalError(route: Route) {
  await route.fulfill({
    status: 500,
    contentType: 'application/json',
    body: JSON.stringify({ error: { code: 'internal_error', message: 'Simulated failure.' } }),
  });
}

async function waitForPracticeReady(page: Page) {
  await expect(page.getByRole('button', { name: 'Start Practice Drill' })).toBeEnabled();
}

async function expectDueToday(page: Page, count: number) {
  await expect(
    page.locator('header').getByText(`Due Today: ${count}`, { exact: true }),
  ).toBeVisible();
}

async function readPrompt(page: Page): Promise<string> {
  return (
    await page.locator('section[aria-labelledby="practice-question-heading"] > p').nth(1).innerText()
  ).trim();
}

async function submitAnswer(page: Page, answer: string, expectedSolved: boolean) {
  const prompt = await readPrompt(page);
  const responsePromise = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === '/api/attempts' && response.request().method() === 'POST';
  });
  await page.getByRole('textbox', { name: 'Your answer' }).fill(answer);
  await page.getByRole('button', { name: 'Submit answer' }).click();
  const response = await responsePromise;
  expect(response.status()).toBe(201);
  const { attempt } = (await response.json()) as { attempt: SavedAttempt };
  expect(attempt).toMatchObject({
    id: expect.any(Number),
    attemptId: expect.stringMatching(/^[A-Za-z0-9-]+$/),
    patternId: expect.any(Number),
    solved: expectedSolved,
    prompt,
    createdAt: expect.stringMatching(isoUtc),
  });
  expect(attempt.solveTimeMs).toBeGreaterThanOrEqual(0);
  expect(attempt.solveTimeMs).toBeLessThanOrEqual(600000);
  expect(['mask', 'anagram']).toContain(attempt.mode);
  return attempt;
}

async function submitByLength(
  page: Page,
  index: number,
  correct: boolean,
  wordsForLength: ReadonlyMap<number, string> = wordsByLength,
): Promise<{ attempt: SavedAttempt; word: string }> {
  await expect(page.getByRole('heading', { name: `Question ${index + 1} of 5` })).toBeVisible();
  const prompt = await readPrompt(page);
  const word = wordsForLength.get(prompt.split(/\s+/).length);
  expect(word).toBeDefined();
  const attempt = await submitAnswer(page, correct ? word! : 'WRONG', correct);
  // The fifth confirmed answer immediately replaces the question with the summary.
  if (index < 4) {
    if (correct) {
      await expect(page.getByText('Correct.', { exact: true })).toBeVisible();
    } else {
      await expect(page.getByText(`Incorrect. The word is ${word!}.`)).toBeVisible();
    }
  }
  return { attempt, word: word! };
}

function expectSchedule(pattern: SavedPattern, attempt: SavedAttempt, boxLevel: number, offsetMs: number) {
  expect(pattern.boxLevel).toBe(boxLevel);
  expect(new Date(pattern.nextReviewAt).getTime()).toBe(
    new Date(attempt.createdAt).getTime() + offsetMs,
  );
}

test('Due Queue is the default, correct answers advance Box Levels, and Practice again returns to Free Practice at zero due', async ({
  page,
}) => {
  await page.goto('/#practice');
  const snapshot = await getDeck(page);
  await assertDeckHasNoHistory(page);

  try {
    const installed = await installWords(page, words);
    for (const pattern of installed) {
      expect(pattern.boxLevel).toBe(1);
      expect(pattern.nextReviewAt).toBe(pattern.createdAt);
    }

    await page.reload();
    await expectDueToday(page, 5);
    await expect(page.getByRole('radio', { name: 'Due Queue' })).toBeChecked();
    await expect(page.getByRole('radio', { name: 'Free Practice' })).not.toBeChecked();
    await waitForPracticeReady(page);

    const requests: string[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.pathname.startsWith('/api/')) {
        requests.push(`${request.method()} ${url.pathname}`);
      }
    });

    const preparationResponse = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname === '/api/drill/due' && response.request().method() === 'GET';
    });
    await page.getByRole('button', { name: 'Start Practice Drill' }).click();
    const dueResponse = await preparationResponse;
    expect(dueResponse.status()).toBe(200);
    const dueBody = (await dueResponse.json()) as { patterns: SavedPattern[]; dueCount: number };
    expect(dueBody.dueCount).toBe(5);
    expect(dueBody.patterns.map(({ id }) => id)).toEqual(installed.map(({ id }) => id));
    await expect(page.getByRole('heading', { name: 'Question 1 of 5' })).toBeVisible();
    expect(requests).toEqual(['GET /api/drill/due']);

    const attempts: SavedAttempt[] = [];
    for (let index = 0; index < 5; index += 1) {
      const { attempt } = await submitByLength(page, index, true);
      expect(attempt.patternId).toBe(installed[index]!.id);
      attempts.push(attempt);
      await expectDueToday(page, 4 - index);
      if (index < 4) {
        await page.getByRole('button', { name: 'Next' }).click();
      }
    }

    await expect(page.getByRole('status')).toContainText('You got 5 of 5 correct.');
    await expect(page.getByRole('button', { name: 'Next' })).toHaveCount(0);
    await expectDueToday(page, 0);

    const afterDrill = await getDeck(page);
    const byId = new Map(afterDrill.map((pattern) => [pattern.id, pattern]));
    for (let index = 0; index < 5; index += 1) {
      const pattern = byId.get(installed[index]!.id);
      expect(pattern).toBeDefined();
      expectSchedule(pattern!, attempts[index]!, 2, DAY_MS);
    }

    const zeroDueResponse = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname === '/api/drill/due' && response.request().method() === 'GET';
    });
    await page.getByRole('button', { name: 'Practice again' }).click();
    const zeroDue = await zeroDueResponse;
    expect(zeroDue.status()).toBe(200);
    expect(await zeroDue.json()).toEqual({ patterns: [], dueCount: 0 });
    await expect(page.getByRole('radio', { name: 'Free Practice' })).toBeChecked();
    await expect(page.getByRole('radio', { name: 'Due Queue' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Start Practice Drill' })).toBeEnabled();
    await expect(page.getByRole('heading', { name: /Question/ })).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveCount(0);
  } finally {
    await restoreDeck(page, snapshot);
  }
});

test('Incorrect Due Queue answers stay due, while Free Practice ignores the due queue yet updates schedules and badge', async ({
  page,
}) => {
  await page.goto('/#practice');
  const snapshot = await getDeck(page);
  await assertDeckHasNoHistory(page);

  try {
    const installed = await installWords(page, words);
    await page.reload();
    await expectDueToday(page, 5);
    await expect(page.getByRole('radio', { name: 'Due Queue' })).toBeChecked();
    await waitForPracticeReady(page);

    await page.getByRole('button', { name: 'Start Practice Drill' }).click();
    const missedAttempts: SavedAttempt[] = [];
    for (let index = 0; index < 5; index += 1) {
      const { attempt } = await submitByLength(page, index, false);
      expect(attempt.patternId).toBe(installed[index]!.id);
      missedAttempts.push(attempt);
      await expectDueToday(page, 5);
      if (index < 4) {
        await page.getByRole('button', { name: 'Next' }).click();
      }
    }

    await expect(page.getByRole('status')).toContainText('You got 0 of 5 correct.');
    await expectDueToday(page, 5);

    const afterMisses = await getDeck(page);
    const byIdAfterMisses = new Map(afterMisses.map((pattern) => [pattern.id, pattern]));
    for (let index = 0; index < 5; index += 1) {
      const pattern = byIdAfterMisses.get(installed[index]!.id);
      expect(pattern).toBeDefined();
      expectSchedule(pattern!, missedAttempts[index]!, 1, 0);
    }

    await page.getByRole('link', { name: 'Back to Deck' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Deck' })).toBeVisible();
    await page.getByRole('link', { name: 'Practice' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Practice' })).toBeVisible();
    await waitForPracticeReady(page);
    await expectDueToday(page, 5);
    await expect(page.getByRole('radio', { name: 'Due Queue' })).toBeChecked();

    const requests: string[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.pathname.startsWith('/api/')) {
        requests.push(`${request.method()} ${url.pathname}`);
      }
    });
    await page.getByRole('radio', { name: 'Free Practice' }).check();
    await expect(page.getByRole('radio', { name: 'Free Practice' })).toBeChecked();
    expect(requests).toEqual([]);

    requests.length = 0;
    await page.getByRole('button', { name: 'Start Practice Drill' }).click();
    await expect(page.getByRole('heading', { name: 'Question 1 of 5' })).toBeVisible();
    expect(requests).toEqual(['GET /api/patterns']);

    const freeAttempts: SavedAttempt[] = [];
    for (let index = 0; index < 5; index += 1) {
      const { attempt } = await submitByLength(page, index, true);
      freeAttempts.push(attempt);
      await expectDueToday(page, 4 - index);
      if (index < 4) {
        await page.getByRole('button', { name: 'Next' }).click();
      }
    }

    await expect(page.getByRole('status')).toContainText('You got 5 of 5 correct.');
    await expectDueToday(page, 0);
    expect(new Set(freeAttempts.map(({ patternId }) => patternId))).toEqual(
      new Set(installed.map(({ id }) => id)),
    );

    const afterFreeDrill = await getDeck(page);
    const byIdAfterFree = new Map(afterFreeDrill.map((pattern) => [pattern.id, pattern]));
    for (const attempt of freeAttempts) {
      const pattern = byIdAfterFree.get(attempt.patternId);
      expect(pattern).toBeDefined();
      expectSchedule(pattern!, attempt, 2, DAY_MS);
    }
  } finally {
    await restoreDeck(page, snapshot);
  }
});

test('Due Queue with fewer than five due words tops up a short deck and fills with a random saved word', async ({
  page,
}) => {
  await page.goto('/#practice');
  const snapshot = await getDeck(page);
  await assertDeckHasNoHistory(page);

  try {
    const dueWords = ['QX', 'QXA', 'QXAB', 'QXABCD'];
    const installed = await installWords(page, dueWords);
    const wordsForLength = new Map([
      [2, 'QX'],
      [3, 'QXA'],
      [4, 'QXAB'],
      [5, 'SLATE'],
      [6, 'QXABCD'],
    ]);

    await page.reload();
    await expectDueToday(page, 4);
    await expect(page.getByRole('radio', { name: 'Due Queue' })).toBeChecked();
    await waitForPracticeReady(page);

    const requests: string[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.pathname.startsWith('/api/')) {
        requests.push(`${request.method()} ${url.pathname}`);
      }
    });

    const topUpResponsePromise = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname === '/api/drill/top-up' && response.request().method() === 'POST';
    });
    await page.getByRole('button', { name: 'Start Practice Drill' }).click();
    const topUpResponse = await topUpResponsePromise;
    expect(topUpResponse.status()).toBe(201);
    const { added } = (await topUpResponse.json()) as { added: SavedPattern[] };
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ word: 'SLATE', boxLevel: 1 });
    expect(added[0]!.nextReviewAt).toBe(added[0]!.createdAt);
    await expect(page.getByRole('heading', { name: 'Question 1 of 5' })).toBeVisible();
    expect(requests).toEqual([
      'GET /api/drill/due',
      'GET /api/patterns',
      'POST /api/drill/top-up',
      'GET /api/patterns',
    ]);

    const attempts: SavedAttempt[] = [];
    for (let index = 0; index < 5; index += 1) {
      const { attempt } = await submitByLength(page, index, true, wordsForLength);
      expect(attempt.patternId).toBe(index < 4 ? installed[index]!.id : added[0]!.id);
      attempts.push(attempt);
      await expectDueToday(page, 4 - index);
      if (index < 4) {
        await page.getByRole('button', { name: 'Next' }).click();
      }
    }
    await expect(page.getByRole('status')).toContainText('You got 5 of 5 correct.');
    await expectDueToday(page, 0);

    const afterDrill = await getDeck(page);
    const byId = new Map(afterDrill.map((pattern) => [pattern.id, pattern]));
    for (const attempt of attempts) {
      const pattern = byId.get(attempt.patternId);
      expect(pattern).toBeDefined();
      expectSchedule(pattern!, attempt, 2, DAY_MS);
    }
  } finally {
    await restoreDeck(page, snapshot);
  }
});

test('Due Queue handles a word deleted before its attempt is saved', async ({ page }) => {
  await page.goto('/#practice');
  const snapshot = await getDeck(page);
  await assertDeckHasNoHistory(page);

  try {
    const installed = await installWords(page, words);
    await page.reload();
    await expectDueToday(page, 5);
    await expect(page.getByRole('radio', { name: 'Due Queue' })).toBeChecked();
    await waitForPracticeReady(page);

    await page.getByRole('button', { name: 'Start Practice Drill' }).click();
    await expect(page.getByRole('heading', { name: 'Question 1 of 5' })).toBeVisible();

    const firstWord = installed[0]!;
    const deleted = await page.request.delete(apiUrl(page, `/api/patterns/${firstWord.id}`));
    expect(deleted.status()).toBe(204);

    const attemptResponsePromise = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname === '/api/attempts' && response.request().method() === 'POST';
    });
    await page.getByRole('textbox', { name: 'Your answer' }).fill(firstWord.word);
    await page.getByRole('button', { name: 'Submit answer' }).click();
    const attemptResponse = await attemptResponsePromise;
    expect(attemptResponse.status()).toBe(404);
    expect(await attemptResponse.json()).toEqual({
      error: { code: 'pattern_not_found', message: expect.any(String) },
    });

    await expect(page.getByRole('alert').filter({ hasText: 'This word was deleted.' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Retry' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Next' })).toHaveCount(0);
    await expect(page.getByRole('status')).not.toContainText('You got');
    await expect(page.getByRole('heading', { name: 'Question 1 of 5' })).toBeVisible();

    const statsResponse = await page.request.get(apiUrl(page, '/api/stats'));
    expect(statsResponse.status()).toBe(200);
    expect(await statsResponse.json()).toEqual({
      byLength: [],
      byTag: [],
      mostMissed: [],
      untaggedWords: 4,
    });
    const dueResponse = await page.request.get(apiUrl(page, '/api/drill/due'));
    expect(await dueResponse.json()).toMatchObject({ dueCount: 4 });

    await page.getByRole('link', { name: 'Leave drill' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Deck' })).toBeVisible();
    await expect(page.getByRole('listitem')).toHaveCount(4);
  } finally {
    await restoreDeck(page, snapshot);
  }
});

test('Due Queue preparation failures show alerts and Retry restarts from the due queue', async ({
  page,
}) => {
  await page.goto('/#practice');
  const snapshot = await getDeck(page);
  await assertDeckHasNoHistory(page);

  try {
    await installWords(page, ['QX', 'QXA']);

    await page.route('**/api/drill/due', failWithInternalError);
    await page.reload();
    const dueAlert = page.getByRole('alert').filter({ hasText: 'Could not load the due queue.' });
    await expect(dueAlert).toBeVisible();
    await expect(page.getByRole('button', { name: 'Start Practice Drill' })).toHaveCount(0);
    await expect(page.locator('header').getByText(/Due Today:/)).toHaveCount(0);

    await page.unroute('**/api/drill/due');
    await dueAlert.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByRole('radio', { name: 'Due Queue' })).toBeChecked();
    await waitForPracticeReady(page);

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
    expect(requests).toEqual(['GET /api/drill/due', 'GET /api/patterns']);
    await page.unroute('**/api/patterns');

    await page.route('**/api/drill/top-up', failWithInternalError);
    requests.length = 0;
    await deckAlert.getByRole('button', { name: 'Retry' }).click();
    const topUpAlert = page.getByRole('alert').filter({
      hasText: 'Could not add Starter Pack words.',
    });
    await expect(topUpAlert).toBeVisible();
    await expect(page.getByRole('heading', { name: /Question/ })).toHaveCount(0);
    expect(requests).toEqual(['GET /api/drill/due', 'GET /api/patterns', 'POST /api/drill/top-up']);
    await page.unroute('**/api/drill/top-up');

    requests.length = 0;
    await topUpAlert.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByRole('heading', { name: 'Question 1 of 5' })).toBeVisible();
    expect(requests).toEqual([
      'GET /api/drill/due',
      'GET /api/patterns',
      'POST /api/drill/top-up',
      'GET /api/patterns',
    ]);
    await expect(page.getByRole('alert')).toHaveCount(0);
  } finally {
    await restoreDeck(page, snapshot);
  }
});
