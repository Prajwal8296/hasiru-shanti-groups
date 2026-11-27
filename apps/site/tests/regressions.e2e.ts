import { test, expect } from '@playwright/test';

test('entity identity and context persist on entity subpages', async ({ page }) => {
  await page.goto('/cooperative/about/');
  const identity = page.getByRole('complementary', { name: 'Legal identity' });
  await expect(identity).toBeVisible();
  await expect(identity.getByText(/credit co-operative society/i)).toBeVisible();
  await expect(page.getByText(/You are viewing the cooperative section/i)).toBeVisible();
  await expect(page.getByRole('navigation', { name: /cooperative section/i })).toBeVisible();
});

test('language toggle keeps the current page and locale', async ({ page }) => {
  await page.goto('/en/cooperative/');
  const toggle = page.getByRole('navigation', { name: 'Language' });
  await expect(toggle.getByRole('link', { name: 'English' })).toHaveAttribute('href', '/en/cooperative/');
  await expect(toggle.getByRole('link', { name: 'हिन्दी' })).toHaveAttribute('href', '/hi/cooperative/');
  await expect(toggle.getByRole('link', { name: 'ಕನ್ನಡ' })).toHaveAttribute('href', '/cooperative/');
});

test('irrelevant entity subpages are not generated', async ({ page }) => {
  expect((await page.goto('/trust/rates/'))?.status()).toBe(404);
  expect((await page.goto('/company/schemes/'))?.status()).toBe(404);
});

test('contact API accepts form-encoded fallback without JavaScript', async ({ request }) => {
  const response = await request.post('/api/contact', {
    headers: { origin: 'http://127.0.0.1:4321', 'cf-connecting-ip': '198.51.100.99' },
    form: {
      entity: 'company',
      name: 'Form Person',
      email: 'form@example.com',
      message: 'Plain form submission.',
      consent: 'true',
    },
    maxRedirects: 0,
  });
  expect([200, 303]).toContain(response.status());
});

test('the bank and insurance disclosure is unequivocal', async ({ page }) => {
  await page.goto('/cooperative/');
  const identity = page.getByRole('complementary', { name: 'Legal identity' });
  const text = (await identity.textContent()) ?? '';
  expect(text).toMatch(/not a bank/i);
  expect(text).not.toMatch(/unless/i);
  expect(text).toMatch(/not insured/i);
});

test('homepage has an entity-scoped search field and robots.txt exists', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('searchbox')).toBeVisible();
  expect((await page.goto('/robots.txt'))?.status()).toBe(200);
});

test('Kannada home has translated chrome', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'ನಿಮಗೆ ಯಾವ ಸಂಸ್ಥೆ ಬೇಕು?' })).toBeVisible();
});
