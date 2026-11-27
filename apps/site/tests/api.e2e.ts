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
    headers: { 'cf-connecting-ip': '198.51.100.1' },
    data: { ...valid, entity: 'trust', consent: false },
  });
  expect(response.status()).toBe(400);
});

test('contact API validates email and entity', async ({ request }) => {
  const badEmail = await request.post('/api/contact', {
    headers: { 'cf-connecting-ip': '198.51.100.2' },
    data: { ...valid, email: 'not-an-email' },
  });
  expect(badEmail.status()).toBe(400);

  const badEntity = await request.post('/api/contact', {
    headers: { 'cf-connecting-ip': '198.51.100.3' },
    data: { ...valid, entity: 'unknown' },
  });
  expect(badEntity.status()).toBe(400);
});

test('contact API rate limits after five requests per minute', async ({ request }) => {
  const visitorIp = `198.51.100.${Math.floor(Math.random() * 200) + 10}`;
  for (let i = 0; i < 5; i += 1) {
    const response = await request.post('/api/contact', {
      headers: { 'cf-connecting-ip': visitorIp },
      data: valid,
    });
    expect(response.status()).toBe(200);
  }
  const blocked = await request.post('/api/contact', {
    headers: { 'cf-connecting-ip': visitorIp },
    data: valid,
  });
  expect(blocked.status()).toBe(429);
});
