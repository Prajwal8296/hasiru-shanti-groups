import { test, expect } from '@playwright/test';

const routes = [
  '/',
  '/en/',
  '/hi/',
  '/cooperative/',
  '/en/cooperative/',
  '/trust/',
  '/company/',
  '/privacy/',
  '/en/privacy/',
  '/notices/',
  '/cooperative/about',
];

test('canonical and hreflang on every route', async ({ page }) => {
  for (const route of routes) {
    await page.goto(route);
    const canonicals = page.locator('link[rel="canonical"]');
    await expect(canonicals, `${route} has one canonical`).toHaveCount(1);
    const href = await canonicals.getAttribute('href');
    expect(href, `${route} canonical matches locale`).toContain(route.replace(/\/$/, '') || '/');

    const hreflangs = await page.locator('link[rel="alternate"][hreflang]').evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute('hreflang')),
    );
    expect(hreflangs).toContain('kn');
    expect(hreflangs).toContain('en');
    expect(hreflangs).toContain('hi');
  }
});

test('missing translation shows labelled stub', async ({ page }) => {
  await page.goto('/hi/cooperative/rates/');
  await expect(page.getByText('Not yet available in this language')).toBeVisible();
  await expect(page.getByRole('link', { name: /Kannada original/i })).toBeVisible();
  const hreflangs = await page.locator('link[rel="alternate"][hreflang]').evaluateAll((nodes) =>
    nodes.map((node) => node.getAttribute('hreflang')),
  );
  expect(hreflangs).not.toContain('hi');
});

test('shared legal pages are not duplicated under entity paths', async ({ page }) => {
  const response = await page.goto('/cooperative/privacy/');
  expect(response?.status()).toBe(404);
});

test('homepage shows the which-entity chooser', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Which one do you need|ನಿಮಗೆ ಯಾವ ಸಂಸ್ಥೆ ಬೇಕು/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /Savings, loans or membership|ಉಳಿತಾಯ, ಸಾಲ/ })).toBeVisible();
});
