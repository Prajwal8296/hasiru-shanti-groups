import { describe, it, expect } from 'vitest';
import { emi, fdMaturity } from '../src/lib/calculators';
import { filterNotices } from '../src/lib/notices';
import type { Notice } from '../src/content.config';

describe('financial calculators', () => {
  it('computes EMI for a 12% 12-month loan', () => {
    expect(emi(100_000, 12, 12)).toBeCloseTo(8884.88, 1);
  });

  it('computes simple-interest FD maturity', () => {
    expect(fdMaturity(100_000, 10, 1)).toBe(110_000);
  });

  it('returns zero for zero months', () => {
    expect(emi(100_000, 12, 0)).toBe(0);
  });
});

describe('notice filtering', () => {
  const notices = [
    { title: 'a', entity: 'cooperative', locale: 'kn', date: '2026-01-01', body: '' },
    { title: 'b', entity: 'trust', locale: 'kn', date: '2026-01-02', body: '' },
    { title: 'c', entity: 'cooperative', locale: 'en', date: '2026-01-03', body: '' },
  ] as Notice[];

  it('keeps only the selected entity and locale', () => {
    expect(filterNotices(notices, 'cooperative', 'kn').map((n) => n.title)).toEqual(['a']);
    expect(filterNotices(notices, 'cooperative', 'en').map((n) => n.title)).toEqual(['c']);
  });
});
