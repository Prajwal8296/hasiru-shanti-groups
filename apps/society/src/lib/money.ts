/**
 * All monetary amounts are integer paise. Never use floating point for money.
 */

export class InvalidMoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidMoneyError';
  }
}

/** Parse a display amount (rupees, at most two decimals) into integer paise. */
export function displayToPaise(input: string): bigint {
  if (typeof input !== 'string') {
    throw new InvalidMoneyError('Money amount must be a string');
  }

  const amount = input.trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(amount)) {
    throw new InvalidMoneyError(`Invalid money amount: ${input}`);
  }

  const [rupees, fraction = ''] = amount.split('.');
  return BigInt(rupees) * 100n + BigInt(fraction.padEnd(2, '0'));
}

/** Format integer paise as grouped rupees with exactly two decimal places. */
export function formatPaise(paise: bigint): string {
  const sign = paise < 0n ? '-' : '';
  const absolute = paise < 0n ? -paise : paise;
  const rupees = (absolute / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const fraction = (absolute % 100n).toString().padStart(2, '0');
  return `${sign}${rupees}.${fraction}`;
}

/** Add two integer-paise amounts without losing a single paise. */
export function addPaise(a: bigint, b: bigint): bigint {
  return a + b;
}
