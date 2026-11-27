import { test, expect } from '@playwright/test';

const valid = {
  entity: 'company',
  name: 'Test Person',
  email: 'person@example.com',
  message: 'I would like to know about your services.',
  consent: true,
};

test('contact API rejects missing consent', async ({ request }) => {
  const response = await request.post('/api/contact', {
    data: { ...valid, entity: 'trust', consent: false },
  });
  expect(response.status()).toBe(400);
});

test('contact API validates email and entity', async ({ request }) => {
  const badEmail = await request.post('/api/contact', {
    data: { ...valid, email: 'not-an-email' },
  });
  expect(badEmail.status()).toBe(400);

  const badEntity = await request.post('/api/contact', {
    data: { ...valid, entity: 'unknown' },
  });
  expect(badEntity.status()).toBe(400);
});

test('contact API rate limits after five requests per minute', async ({ request }) => {
  for (let i = 0; i < 5; i += 1) {
    const response = await request.post('/api/contact', { data: valid });
    expect(response.status()).toBe(200);
  }
  const blocked = await request.post('/api/contact', { data: valid });
  expect(blocked.status()).toBe(429);
});
