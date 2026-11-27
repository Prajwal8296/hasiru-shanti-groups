import { test, expect } from '@playwright/test';

test('mobile section menu opens and closes', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/');
  const toggle = page.getByRole('button', { name: 'Open section menu' });
  await expect(toggle).toBeVisible();
  await toggle.click();
  const panel = page.getByRole('navigation', { name: 'Sections' });
  await expect(panel).toBeVisible();
  await expect(page.getByRole('button', { name: 'Close section menu' })).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
});

test('mobile header does not overlap page content', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  for (const route of ['/', '/cooperative/', '/contact/']) {
    await page.goto(route);
    const headerBottom = await page.locator('header.nav').evaluate((el) => el.getBoundingClientRect().bottom);
    const firstHeadingTop = await page.locator('main h1').first().evaluate((el) => el.getBoundingClientRect().top);
    expect(firstHeadingTop, `${route} heading is below the fixed header`).toBeGreaterThan(headerBottom);
  }
});
