import { expect, test } from '@playwright/test';

// Browser e2e needs a migrated and seeded Postgres. Phase 0 verification in
// this environment has no Postgres server; PGlite integration tests and the
// shell component test are the authoritative checks without a database.
const hasDatabase = Boolean(process.env.DATABASE_URL);

test.describe('app shell', () => {
  test.skip(
    !hasDatabase,
    'requires DATABASE_URL with a migrated and seeded Postgres; shell component test covers markup and focus styles without it',
  );

  test('signed-in user sees Phase 0 navigation and a visible keyboard focus ring', async ({
    page,
  }) => {
    const password = process.env.SEED_USER_PASSWORD ?? 'ChangeMe123!';

    await page.goto('/login');
    await page.getByLabel('Email').fill('demo@hasirushanti.in');
    await page.getByLabel('Password').fill(password);
    await page.getByRole('button', { name: /sign in/i }).click();
    await page.waitForURL('/');

    const nav = page.getByRole('navigation', { name: 'Main navigation' });
    const links = ['Dashboard', 'Members', 'Branches', 'Users', 'Settings'];
    for (const name of links) {
      await expect(nav.getByRole('link', { name })).toBeVisible();
    }

    const firstLink = nav.getByRole('link', { name: 'Dashboard' });
    // Tab from the document start; a skip link may be the first stop.
    for (let i = 0; i < 8 && !(await firstLink.evaluate((el) => el === document.activeElement)); i++) {
      await page.keyboard.press('Tab');
    }
    await expect(firstLink).toBeFocused();

    const outline = await firstLink.evaluate((el) => {
      const style = getComputedStyle(el);
      return { style: style.outlineStyle, width: style.outlineWidth };
    });
    expect(outline.style).not.toBe('none');
    expect(parseFloat(outline.width)).toBeGreaterThanOrEqual(2);
  });
});
