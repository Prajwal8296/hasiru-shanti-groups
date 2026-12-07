import { expect, test } from '@playwright/test';

// Browser e2e needs a migrated and seeded Postgres. Phase 1A verification in
// this environment has no Postgres server; the PGlite savings integration
// tests are the authoritative checks without a database.
const hasDatabase = Boolean(process.env.DATABASE_URL);

test.describe('savings transactions', () => {
  test.skip(
    !hasDatabase,
    'requires DATABASE_URL with a migrated and seeded Postgres; PGlite integration tests cover savings without it',
  );

  test('an account posts a deposit and records an audited reversal', async ({ page }) => {
    const password = process.env.SEED_USER_PASSWORD ?? 'ChangeMe123!';
    const code = `E2E${Date.now().toString().slice(-6)}`;

    await page.goto('/login');
    await page.getByLabel('Email').fill('demo@hasirushanti.in');
    await page.getByLabel('Password').fill(password);
    await page.getByRole('button', { name: /sign in/i }).click();
    await page.waitForURL('/');

    // A scheme, a verified branch gate and a member account are prerequisites.
    await page.goto('/savings/schemes');
    await page.getByLabel('Code', { exact: true }).fill(code);
    await page.getByLabel('Name', { exact: true }).fill('E2E regular');
    await page.getByLabel('Rate (basis points)').fill('500');
    await page.getByLabel('Branch', { exact: true }).selectOption({ label: 'KA — Karnataka' });
    await page.getByRole('button', { name: 'Add scheme' }).click();
    await expect(page.getByRole('table', { name: /schemes/i })).toContainText(code);

    await page.goto('/settings/rules');
    const kaRules = page.getByTestId('rules-branch-KA');
    await kaRules.getByLabel('Savings rate (bps)').fill('500');
    await kaRules.getByRole('button', { name: 'Save KA rules' }).click();
    await kaRules.getByRole('button', { name: 'Verify KA rules' }).click();
    await expect(page.getByText(/Rules verified for 1 of 1 branch/)).toBeVisible();

    await page.goto('/savings/accounts/new');
    await page.getByRole('link', { name: 'Select', exact: true }).first().click();
    await page.getByLabel('Branch', { exact: true }).selectOption({ label: 'KA — Karnataka' });
    // The account form renders `${scheme.code} — ${scheme.name} (${branch.code})`,
    // so select by the option value found via the stable label prefix instead
    // of guessing the full option text.
    const schemeSelect = page.getByLabel('Scheme', { exact: true });
    const schemeValue = await schemeSelect
      .locator('option')
      .filter({ hasText: `${code} — E2E regular` })
      .getAttribute('value');
    expect(schemeValue).not.toBeNull();
    await schemeSelect.selectOption({ value: schemeValue! });
    await page.getByRole('button', { name: 'Open account' }).click();
    await expect(page).toHaveURL(/\/savings\/accounts\?created=1/);

    const accountLink = page.getByRole('table', { name: /accounts/i }).getByRole('link').first();
    const accountNo = (await accountLink.innerText()).trim();
    await accountLink.click();
    await expect(page.getByRole('heading', { name: `Savings account ${accountNo}` })).toBeVisible();

    await page.locator('#deposit-amount').fill('100.50');
    await page.getByRole('button', { name: 'Post deposit' }).click();
    await expect(page.getByText('Deposit posted.')).toBeVisible();
    const table = page.getByRole('table', { name: /transactions/i });
    await expect(table).toContainText('Deposit');
    await expect(table).toContainText('₹100.50');

    await table.locator('input[name="reason"]').first().fill('Entered in error');
    await table.getByRole('button', { name: 'Reverse' }).first().click();
    await expect(page.getByText(/Transaction reversed/)).toBeVisible();
    await expect(table).toContainText('Correction');
    await expect(table).toContainText('Reversed');
    await expect(page.getByText('₹0.00').first()).toBeVisible();

    // Phase 1A navigation and live dashboard count verification gate.
    const nav = page.getByRole('navigation', { name: 'Main navigation' });
    await expect(nav.getByRole('link', { name: 'Savings schemes' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Savings accounts' })).toBeVisible();
    await nav.getByRole('link', { name: 'Savings accounts' }).click();
    await expect(page).toHaveURL(/\/savings\/accounts/);

    await page.goto('/');
    await expect(page.getByTestId('dashboard-savings-account-count')).toBeVisible();
    const shownCount = Number(
      await page.getByTestId('dashboard-savings-account-count').innerText(),
    );
    expect(shownCount).toBeGreaterThanOrEqual(1);
  });
});
