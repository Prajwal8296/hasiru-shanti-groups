import { expect, test } from '@playwright/test';

const SESSION_COOKIE = 'society_session';

// Browser e2e needs a running Postgres with the foundation migration and seed.
// Phase 0 verification in this environment has no Postgres server; the PGlite
// integration tests in tests/unit/auth.test.ts are the authoritative auth check.
const hasDatabase = Boolean(process.env.DATABASE_URL);

test.describe('authentication', () => {
  test.skip(
    !hasDatabase,
    'requires DATABASE_URL with a migrated and seeded Postgres; PGlite integration tests cover auth without it',
  );

  test('seeded admin signs in, reaches the app and signs out to /login', async ({ page }) => {
    const password = process.env.SEED_USER_PASSWORD ?? 'ChangeMe123!';

    await page.goto('/login');
    await expect(page.getByRole('heading', { name: /sign in/i })).toBeVisible();
    await page.getByLabel('Email').fill('demo@hasirushanti.in');
    await page.getByLabel('Password').fill(password);
    await page.getByRole('button', { name: /sign in/i }).click();

    await page.waitForURL('/');
    await expect(page).not.toHaveURL(/\/login/);
    const cookies = await page.context().cookies();
    expect(cookies.find((cookie) => cookie.name === SESSION_COOKIE)?.httpOnly).toBe(true);

    await page.getByRole('button', { name: /sign out/i }).click();
    await page.waitForURL(/\/login$/);
    await expect(page.getByLabel('Email')).toBeVisible();
  });
});
