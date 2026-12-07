import { describe, expect, it } from 'vitest';
import { INDIA_TIME_ZONE, todayInIndia } from '../../src/lib/dates';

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
