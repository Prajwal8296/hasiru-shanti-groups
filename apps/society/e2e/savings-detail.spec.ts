import { expect, test } from '@playwright/test';

// Runs against the embedded PGlite dev database that `next dev` seeds, so no
// external Postgres is required. This guards an RSC-boundary regression: the
// deposit/withdraw server actions used to close over a local function, which
// crashed the whole detail page at render time. Plain SSR unit tests cannot
// catch that class of bug, only a real Next server can.
test.describe('savings account detail', () => {
  // Dev-server compilation of several routes fits poorly in the default 30s.
  test.setTimeout(120_000);

  test('renders the posting forms and accepts a deposit', async ({ page }) => {
    const password = process.env.SEED_USER_PASSWORD ?? 'ChangeMe123!';
    const code = `E2E${Date.now().toString().slice(-6)}`;

    await page.goto('/login');
    await page.getByLabel('Email').fill('demo@hasirushanti.in');
    await page.getByLabel('Password').fill(password);
    await page.getByRole('button', { name: /sign in/i }).click();
    await page.waitForURL('/');

    await page.goto('/savings/schemes');
    await page.getByRole('textbox', { name: 'Code' }).fill(code);
    await page.getByRole('textbox', { name: 'Name' }).fill('E2E regular');
    await page.getByLabel('Rate (basis points)').fill('500');
    await page.getByRole('button', { name: 'Add scheme' }).click();

    await page.goto('/settings/rules');
    const kaRules = page.getByTestId('rules-branch-KA');
    await kaRules.getByLabel('Savings rate (bps)').fill('500');
    await kaRules.getByRole('button', { name: 'Save KA rules' }).click();
    await kaRules.getByRole('button', { name: 'Verify KA rules' }).click();
    await expect(kaRules.getByText(/^Verified /)).toBeVisible();
    // Evidence checkpoint: the verified state must be committed, not just rendered.
    await page.goto('/settings/rules');
    await expect(page.getByTestId('rules-branch-KA').getByText(/^Verified /)).toBeVisible();

    await page.goto('/savings/accounts/new');
    await page.getByRole('link', { name: 'Select', exact: true }).first().click();
    await page.locator('#new-account-branch').selectOption({ label: 'KA — Karnataka' });
    const schemeSelect = page.locator('#new-account-scheme');
    const schemeValue = await schemeSelect
      .locator('option')
      .evaluateAll(
        (options, prefix) =>
          options.find((option) => option.textContent?.startsWith(prefix))?.getAttribute('value') ??
          null,
        code,
      );
    expect(schemeValue).not.toBeNull();
    await schemeSelect.selectOption({ value: schemeValue! });
    await page.getByRole('button', { name: 'Open account' }).click();
    await expect(page).toHaveURL(/\/savings\/accounts\?created=1/);

    const accountLink = page.getByRole('table', { name: /accounts/i }).getByRole('link').last();
    const accountNo = (await accountLink.innerText()).trim();
    await accountLink.click();

    // The whole page used to fail here with an RSC serialization error.
    await expect(page.getByRole('heading', { name: `Savings account ${accountNo}` })).toBeVisible();
    await expect(page.getByText("This page couldn't load")).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Post deposit' })).toBeVisible();

    // The posting form works end to end.
    await page.getByLabel('Amount (₹)').first().fill('100');
    await page.getByLabel('Memo').first().fill('E2E deposit');
    await page.getByRole('button', { name: 'Post deposit' }).click();
    await expect(page).toHaveURL(/posted=deposit/);
    await expect(page.getByText('Deposit posted.')).toBeVisible();
    await expect(
      page.getByRole('table', { name: /Transactions for savings account/ }).getByRole('cell', { name: '₹100.00' }),
    ).toBeVisible();
  });
});
