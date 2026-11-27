import { test, expect } from '@playwright/test';

test('contact form reports field errors before sending', async ({ page }) => {
  await page.goto('/contact/');
  await page.fill('#cf-name', 'A Person');
  await page.fill('#cf-email', 'not-an-email');
  await page.fill('#cf-message', 'A question about membership.');
  await page.getByRole('button', { name: 'Send enquiry' }).click();

  await expect(page.locator('#cf-email-error')).toContainText('Write an email address with an @.');
  await expect(page.locator('#cf-email')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByRole('status')).toContainText('fields need attention');
});

test('contact form shows a success status after a valid submit', async ({ page }) => {
  await page.context().setExtraHTTPHeaders({ 'cf-connecting-ip': `203.0.113.${Math.floor(Math.random() * 200) + 10}` });
  await page.goto('/contact/');
  await page.fill('#cf-name', 'A Person');
  await page.fill('#cf-email', 'person@example.com');
  await page.fill('#cf-message', 'A question about membership.');
  await page.locator('#cf-consent').check();
  await page.getByRole('button', { name: 'Send enquiry' }).click();

  await expect(page.getByRole('status')).toContainText('Your enquiry is in.');
});
