import { describe, expect, it } from 'vitest';
import {
  INDIA_TIME_ZONE,
  formatIndiaDate,
  formatIndiaDateTime,
  indiaDayEndUtcExclusive,
  indiaDayStartUtc,
  todayInIndia,
} from '../../src/lib/dates';

const lateEveningUtc = new Date('2026-12-03T20:30:00Z');

describe('todayInIndia', () => {
  it('rolls over to the next IST day after 18:30 UTC', () => {
    expect(INDIA_TIME_ZONE).toBe('Asia/Kolkata');
    expect(todayInIndia(lateEveningUtc)).toBe('2026-12-04');
  });

  it('stays on the previous day just before the IST midnight boundary', () => {
    expect(todayInIndia(new Date('2026-12-03T18:29:59Z'))).toBe('2026-12-03');
  });

  it('starts the new IST day exactly at 18:30 UTC', () => {
    expect(todayInIndia(new Date('2026-12-03T18:30:00Z'))).toBe('2026-12-04');
  });
});

describe('formatIndiaDate', () => {
  it('formats the instant in IST as DD Mon YYYY', () => {
    expect(formatIndiaDate(lateEveningUtc)).toBe('04 Dec 2026');
  });
});

describe('formatIndiaDateTime', () => {
  it('formats the instant in IST as DD Mon YYYY, HH:mm', () => {
    expect(formatIndiaDateTime(lateEveningUtc)).toBe('04 Dec 2026, 02:00');
  });
});

describe('indiaDayStartUtc', () => {
  it('returns IST midnight as a UTC instant', () => {
    expect(indiaDayStartUtc('2026-12-04')).toEqual(
      new Date('2026-12-03T18:30:00.000Z'),
    );
  });
});

describe('indiaDayEndUtcExclusive', () => {
  it('returns the next IST midnight as a UTC instant', () => {
    expect(indiaDayEndUtcExclusive('2026-12-04')).toEqual(
      new Date('2026-12-04T18:30:00.000Z'),
    );
  });

  it('is exactly 24 hours after the day start', () => {
    const start = indiaDayStartUtc('2026-12-04');
    const end = indiaDayEndUtcExclusive('2026-12-04');
    expect(end.getTime() - start.getTime()).toBe(24 * 60 * 60 * 1000);
  });
});

describe('day helpers input validation', () => {
  const malformed = ['2026-12-4', 'not-a-day', '2026-13-04', '2026-02-30'];

  for (const day of malformed) {
    it(`rejects malformed day ${day}`, () => {
      expect(() => indiaDayStartUtc(day)).toThrow(/YYYY-MM-DD/);
      expect(() => indiaDayEndUtcExclusive(day)).toThrow(/YYYY-MM-DD/);
    });
  }
});
