import { expect, test } from '@playwright/test';

// Browser e2e needs a migrated and seeded Postgres. Phase 0 verification in
// this environment has no Postgres server; the PGlite integration tests are
// the authoritative checks without a database.
const hasDatabase = Boolean(process.env.DATABASE_URL);

test.describe('phase 0 verification gate', () => {
  test.skip(
    !hasDatabase,
    'requires DATABASE_URL with a migrated and seeded Postgres; PGlite integration tests cover counts and the rules gate without it',
  );

  test('seeded dashboard shows live counts and an unverified rules gate', async ({ page }) => {
    const password = process.env.SEED_USER_PASSWORD ?? 'ChangeMe123!';

    await page.goto('/login');
    await page.getByLabel('Email').fill('demo@hasirushanti.in');
    await page.getByLabel('Password').fill(password);
    await page.getByRole('button', { name: /sign in/i }).click();
    await page.waitForURL('/');

    // seed.ts creates exactly one KA branch and one KA-1 member on a fresh DB.
    const main = page.getByRole('main');
    await expect(main.getByRole('term', { name: 'Members' })).toBeVisible();
    await expect(page.getByTestId('dashboard-member-count')).toHaveText('1');
    await expect(main.getByRole('term', { name: 'Branches' })).toBeVisible();
    await expect(page.getByTestId('dashboard-branch-count')).toHaveText('1');
    await expect(page.getByText('Rules not verified', { exact: true })).toBeVisible();
  });
});
