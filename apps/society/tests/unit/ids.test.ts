import { describe, expect, it } from 'vitest';
import { formatMemberNo } from '../../src/lib/ids';

describe('formatMemberNo', () => {
  it('pads the sequence to six digits', () => {
    expect(formatMemberNo('KA', 7)).toBe('KA-000007');
  });

  it('keeps sequences that already fill six digits unchanged', () => {
    expect(formatMemberNo('KA', 123456)).toBe('KA-123456');
  });
});
