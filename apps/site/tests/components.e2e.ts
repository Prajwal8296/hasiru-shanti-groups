import { test, expect } from '@playwright/test';
import { entities } from '../src/config/entities';

test('entity identity block on every entity page', async ({ page }) => {
  for (const entity of entities) {
    await page.goto(`/${entity.slug}/`);
    const identity = page.getByRole('complementary', { name: 'Legal identity' });
    await expect(identity.getByText(entity.legalName)).toBeVisible();
    await expect(identity.getByText(entity.registrationNo)).toBeVisible();
    await expect(identity.getByText(entity.regulator)).toBeVisible();
  }
});

test('header has language toggle and notice link', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'English' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'हिन्दी' })).toBeVisible();
  await expect(page.getByRole('link', { name: /notices|सूचनाए/i })).toBeVisible();
});

test('no stock-photo placeholders', async ({ page }) => {
  await page.goto('/');
  expect(await page.locator('img[src*="unsplash"], img[alt*="stock" i], img[alt="Awesome Image"]').count()).toBe(0);
});
