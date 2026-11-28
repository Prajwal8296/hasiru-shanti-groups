import { expect, test } from '@playwright/test';

// Browser e2e needs a migrated and seeded Postgres. Phase 0 verification in
// this environment has no Postgres server; the PGlite member integration tests
// are the authoritative checks without a database.
const hasDatabase = Boolean(process.env.DATABASE_URL);

test.describe('member records', () => {
  test.skip(
    !hasDatabase,
    'requires DATABASE_URL with a migrated and seeded Postgres; PGlite integration tests cover members without it',
  );

  test('a member is created, searched, viewed with audited KYC, and edited', async ({ page }) => {
    const password = process.env.SEED_USER_PASSWORD ?? 'ChangeMe123!';
    const name = `E2E Member ${Date.now()}`;
    const mobile = '9876543210';

    await page.goto('/login');
    await page.getByLabel('Email').fill('demo@hasirushanti.in');
    await page.getByLabel('Password').fill(password);
    await page.getByRole('button', { name: /sign in/i }).click();
    await page.waitForURL('/');

    await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Members' }).click();
    await expect(page.getByRole('heading', { name: 'Members' })).toBeVisible();
    await page.getByRole('link', { name: 'Add member' }).click();

    await page.getByLabel('Branch', { exact: true }).selectOption({ label: 'KA — Karnataka' });
    await page.getByLabel('Name', { exact: true }).fill(name);
    await page.getByLabel('Enroll date').fill('2026-01-15');
    await page.getByLabel('Aadhaar/GST').fill('123456789012');
    await page.getByLabel('PAN').fill('ABCDE1234F');
    await page.getByLabel('Mobile').fill(mobile);
    await page.getByRole('button', { name: 'Save member' }).click();

    await expect(page).toHaveURL(/\/members/);
    await page.getByLabel('Search members').fill(name);
    await page.getByRole('button', { name: 'Search' }).click();
    await expect(page.getByRole('table', { name: /members/i })).toContainText(name);

    await page.getByRole('link', { name: name }).click();
    await expect(page.getByRole('heading', { name })).toBeVisible();
    await expect(page.getByText('123456789012')).toBeVisible();
    await expect(page.getByText('ABCDE1234F')).toBeVisible();
    await expect(page.getByText(/KYC identifiers were decrypted and logged/i)).toBeVisible();

    await page.getByRole('link', { name: 'Edit member' }).click();
    await page.getByLabel('Mobile').fill('9123456789');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('9123456789')).toBeVisible();
    // Never expose unlogged KYC plaintext in the list or edit form.
    await page.getByRole('link', { name: 'Members' }).click();
    await expect(page.getByRole('table', { name: /members/i })).not.toContainText('ABCDE1234F');
  });
});
