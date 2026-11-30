import { describe, expect, it } from 'vitest';
import {
  InvalidMoneyError,
  addPaise,
  displayToPaise,
  formatPaise,
} from '../../src/lib/money';

describe('displayToPaise', () => {
  it('converts a two-decimal display amount to integer paise', () => {
    expect(displayToPaise('1234.56')).toBe(123456n);
  });

  it('accepts whole rupees and one-decimal amounts', () => {
    expect(displayToPaise('12')).toBe(1200n);
    expect(displayToPaise('12.3')).toBe(1230n);
  });

  it('rejects more than two decimal places', () => {
    expect(() => displayToPaise('1.005')).toThrow(InvalidMoneyError);
  });

  it('rejects negative values', () => {
    expect(() => displayToPaise('-1')).toThrow(InvalidMoneyError);
  });

  it('rejects non-numeric input', () => {
    for (const input of ['', 'abc', '1.2.3', '1e3', '12,34', '1 000']) {
      expect(() => displayToPaise(input), input).toThrow(InvalidMoneyError);
    }
  });
});

describe('formatPaise', () => {
  it('formats integer paise as grouped rupees with two decimals', () => {
    expect(formatPaise(123456n)).toBe('1,234.56');
  });

  it('pads sub-rupee amounts and zero without rounding', () => {
    expect(formatPaise(5n)).toBe('0.05');
    expect(formatPaise(1n)).toBe('0.01');
    expect(formatPaise(0n)).toBe('0.00');
  });

  it('groups the rupee part in threes', () => {
    expect(formatPaise(100000000n)).toBe('1,000,000.00');
  });

  it('shows the sign for negative balances', () => {
    expect(formatPaise(-123456n)).toBe('-1,234.56');
  });
});

describe('addPaise', () => {
  it('adds integer paise exactly', () => {
    expect(addPaise(123456n, 7n)).toBe(123463n);
  });

  it('adds signed amounts exactly', () => {
    expect(addPaise(100n, -250n)).toBe(-150n);
  });
});
