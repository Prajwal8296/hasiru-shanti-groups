import { describe, expect, it } from 'vitest';
import { formatAccountNo, formatMemberNo } from '../../src/lib/ids';

describe('formatMemberNo', () => {
  it('pads the sequence to six digits', () => {
    expect(formatMemberNo('KA', 7)).toBe('KA-000007');
  });

  it('keeps sequences that already fill six digits unchanged', () => {
    expect(formatMemberNo('KA', 123456)).toBe('KA-123456');
  });
});

describe('formatAccountNo', () => {
  it('pads the sequence to six digits and adds the savings segment', () => {
    expect(formatAccountNo('KA', 7)).toBe('KA-SB-000007');
  });

  it('keeps sequences that already fill six digits unchanged', () => {
    expect(formatAccountNo('KA', 123456)).toBe('KA-SB-123456');
  });
});
