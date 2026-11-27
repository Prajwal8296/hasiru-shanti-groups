import { describe, it, expect } from 'vitest';
import { allowRequest } from '../src/lib/rate-limit';
import { normalizeSanityDocument } from '../src/lib/sanity';

describe('contact rate limiting', () => {
  it('shares one five-request budget across entities for the same IP', () => {
    const key = 'ip:198.51.100.10';
    for (let i = 0; i < 5; i += 1) expect(allowRequest(key)).toBe(true);
    expect(allowRequest(key)).toBe(false);
  });
});

describe('Sanity document normalization', () => {
  it('turns an entity reference and Portable Text into renderable values', () => {
    const doc = normalizeSanityDocument({
      _id: 'n1',
      _type: 'notice',
      title: 'AGM notice',
      entity: { _type: 'reference', _ref: 'entity.cooperative' },
      date: '2026-08-01',
      body: [{ _type: 'block', children: [{ _type: 'span', text: 'Annual general meeting.' }] }],
      locale: 'kn',
    });
    expect(doc.entity).toBe('cooperative');
    expect(doc.body).toBe('Annual general meeting.');
  });

  it('throws for an invalid document instead of dropping it silently', () => {
    expect(() => normalizeSanityDocument({ _id: 'n2', _type: 'notice', title: 42 })).toThrow();
  });
});
