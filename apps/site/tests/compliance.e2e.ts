import { test, expect } from '@playwright/test';

test('co-operative compliance content is published', async ({ page }) => {
  await page.goto('/cooperative/governance/');
  await expect(page.getByRole('heading', { name: /bye-laws/i })).toBeVisible();
  await expect(page.getByRole('heading', { name: /board of directors/i })).toBeVisible();
  await expect(page.getByRole('heading', { name: /annual report/i })).toBeVisible();
  await expect(page.getByRole('heading', { name: /audited accounts/i })).toBeVisible();
  await expect(page.getByRole('heading', { name: /AGM and election notices/i })).toBeVisible();
});

test('trust compliance content is published', async ({ page }) => {
  await page.goto('/trust/governance/');
  await expect(page.getByRole('heading', { name: /trustees/i })).toBeVisible();
  await expect(page.getByText(/12A/i)).toBeVisible();
  await expect(page.getByText(/80G/i)).toBeVisible();
  await expect(page.getByText(/NGO Darpan/i)).toBeVisible();
});

test('company compliance content is published', async ({ page }) => {
  await page.goto('/company/governance/');
  await expect(page.getByText(/CIN/i).first()).toBeVisible();
  await expect(page.getByText(/MGT-7/i)).toBeVisible();
  await expect(page.getByRole('heading', { name: /CSR/i })).toBeVisible();
  await expect(page.getByText(/POSH/i)).toBeVisible();
});

test('grievance and verification routes are complete', async ({ page }) => {
  await page.goto('/grievance/');
  await expect(page.getByText('1930')).toBeVisible();
  await expect(page.getByRole('link', { name: /cybercrime.gov.in/i })).toBeVisible();

  await page.goto('/verify/');
  await expect(page.getByText(/verify our registrations/i)).toBeVisible();
  await expect(page.getByRole('link', { name: 'MCA21' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'NGO Darpan' })).toBeVisible();
});

test('privacy notice is DPDP-aware', async ({ page }) => {
  await page.goto('/privacy/');
  await expect(page.getByText(/Digital Personal Data Protection/i)).toBeVisible();
  await expect(page.getByRole('heading', { name: /Grievance Officer/i })).toBeVisible();
});
