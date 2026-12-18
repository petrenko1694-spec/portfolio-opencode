import { expect, test, type Page } from '@playwright/test';

async function searchByMask(page: Page, mask: string) {
  await page.getByRole('textbox', { name: 'Mask' }).fill(mask);
  const responsePromise = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === '/api/search' && response.request().method() === 'GET';
  });
  await page.getByRole('button', { name: 'Search' }).click();
  return responsePromise;
}

async function waitForSavedWords(page: Page) {
  await expect(page.getByText('Loading saved words…')).toHaveCount(0);
}

test('Solver searches words, marks Starter Pack entries, and saves an unsaved word across reload', async ({
  page,
}) => {
  const patternsPromise = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === '/api/patterns' && response.request().method() === 'GET';
  });
  await page.goto('/');

  await expect(page.getByRole('heading', { level: 1, name: 'Solver' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Solver' })).toHaveAttribute('aria-current', 'page');
  const initialPatternsResponse = await patternsPromise;
  expect(initialPatternsResponse.status()).toBe(200);
  const initialPatterns = (await initialPatternsResponse.json()) as {
    patterns: Array<{ word: string }>;
  };
  const ableAlreadyExists = initialPatterns.patterns.some(({ word }) => word === 'ABLE');
  expect(initialPatterns.patterns).toHaveLength(ableAlreadyExists ? 16 : 15);
  expect(initialPatterns.patterns.map(({ word }) => word)).toContain('SLATE');
  await waitForSavedWords(page);
  await expect(page.getByText('Enter a mask, a letter pool, or both.')).toBeVisible();

  const maskResponse = await searchByMask(page, '_ A _ _ T');
  expect(maskResponse.status()).toBe(200);
  expect(await maskResponse.json()).toEqual({
    words: ['HABIT', 'PAINT', 'WAIST'],
    truncated: false,
  });
  await expect(page.getByRole('listitem')).toHaveCount(3);
  await expect(page.getByText('HABIT')).toBeVisible();
  await expect(page.getByText('PAINT')).toBeVisible();
  await expect(page.getByText('WAIST')).toBeVisible();

  const slateResponse = await searchByMask(page, 'S L A T E');
  expect(slateResponse.status()).toBe(200);
  expect(await slateResponse.json()).toEqual({ words: ['SLATE'], truncated: false });
  const slateRow = page.getByRole('listitem').filter({ hasText: 'SLATE' });
  await expect(slateRow.getByText('Saved')).toBeVisible();
  await expect(slateRow.getByRole('button', { name: 'Save to Deck' })).toBeDisabled();

  const ableResponse = await searchByMask(page, 'A B L E');
  expect(ableResponse.status()).toBe(200);
  expect(await ableResponse.json()).toEqual({ words: ['ABLE'], truncated: false });
  const ableRow = page.getByRole('listitem').filter({ hasText: 'ABLE' });
  const ableSaveButton = ableRow.getByRole('button', { name: 'Save to Deck' });

  // A CI retry may encounter the row created by a previous partial attempt. In a fresh test DB,
  // ABLE is not seeded and this branch saves it through the UI.
  if (await ableSaveButton.isEnabled()) {
    await ableSaveButton.click();
    const saveForm = page.getByRole('form', { name: 'Save ABLE to your deck' });
    await saveForm.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Saved to your deck.')).toBeVisible();
  } else {
    await expect(ableRow.getByText('Saved')).toBeVisible();
  }
  await expect(ableRow.getByRole('button', { name: 'Save to Deck' })).toBeDisabled();

  const reloadPatternsPromise = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === '/api/patterns' && response.request().method() === 'GET';
  });
  await page.reload();
  const reloadPatternsResponse = await reloadPatternsPromise;
  expect(reloadPatternsResponse.status()).toBe(200);
  await waitForSavedWords(page);

  const ableAfterReloadResponse = await searchByMask(page, 'A B L E');
  expect(ableAfterReloadResponse.status()).toBe(200);
  expect(await ableAfterReloadResponse.json()).toEqual({ words: ['ABLE'], truncated: false });
  const ableRowAfterReload = page.getByRole('listitem').filter({ hasText: 'ABLE' });
  await expect(ableRowAfterReload.getByText('Saved')).toBeVisible();
  await expect(ableRowAfterReload.getByRole('button', { name: 'Save to Deck' })).toBeDisabled();
});
