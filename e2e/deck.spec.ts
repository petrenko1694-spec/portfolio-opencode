import { expect, test, type Page } from '@playwright/test';

async function searchAble(page: Page) {
  await page.getByRole('link', { name: 'Solver' }).click();
  await page.getByRole('textbox', { name: 'Mask' }).fill('A B L E');
  const searchResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === '/api/search' && response.request().method() === 'GET';
  });
  await page.getByRole('button', { name: 'Search' }).click();
  expect((await searchResponse).status()).toBe(200);
  const ableResult = page.getByRole('listitem').filter({ hasText: 'ABLE' });
  await expect(ableResult).toBeVisible();

  const saveButton = ableResult.getByRole('button', { name: 'Save to Deck' });
  if (await saveButton.isEnabled()) {
    await saveButton.click();
    const saveForm = page.getByRole('form', { name: 'Save ABLE to your deck' });
    await saveForm.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Saved to your deck.')).toBeVisible();
  }
}

test('Deck cancels then confirms deleting ABLE and moves focus', async ({ page }) => {
  await page.goto('/#deck');
  await expect(page.getByRole('heading', { level: 1, name: 'Deck' })).toBeVisible();
  await expect(page.getByText('Loading your deck…')).toHaveCount(0);

  let deckRow = page.getByRole('listitem').filter({ hasText: 'ABLE' });
  if ((await deckRow.count()) === 0) {
    await searchAble(page);
    await page.getByRole('link', { name: 'Deck' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Deck' })).toBeVisible();
    await expect(page.getByText('Loading your deck…')).toHaveCount(0);
    deckRow = page.getByRole('listitem').filter({ hasText: 'ABLE' });
  }
  await expect(deckRow).toBeVisible();

  let deleteRequests = 0;
  page.on('request', (request) => {
    if (request.method() === 'DELETE' && new URL(request.url()).pathname.startsWith('/api/patterns/')) {
      deleteRequests += 1;
    }
  });

  await deckRow.getByRole('button', { name: 'Delete' }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete ABLE?' });
  await expect(dialog.getByText('This also deletes its drill attempts and their stats.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  expect(deleteRequests).toBe(0);
  await expect(deckRow).toBeVisible();

  await deckRow.getByRole('button', { name: 'Delete' }).click();
  const deleteResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname.startsWith('/api/patterns/') && response.request().method() === 'DELETE';
  });
  await page.getByRole('dialog', { name: 'Delete ABLE?' }).getByRole('button', { name: 'Delete' }).click();
  expect((await deleteResponse).status()).toBe(204);
  await expect(deckRow).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('tabindex'))).toBe('-1');
  expect(deleteRequests).toBe(1);
});
