import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import { ForbiddenError } from '../../src/lib/rbac/guards';
import { RulesNotVerifiedError } from '../../src/lib/rules/gate';
import {
  classifyPostFailure,
  classifyReverseFailure,
  savingsFailureUrl,
} from '../../src/lib/savings/errors';
import {
  AccountClosedError,
  InsufficientBalanceError,
  ReversalOfReversalError,
  TransactionAlreadyReversedError,
} from '../../src/lib/savings/service';

describe('classifyPostFailure', () => {
  it('maps an insufficient balance to the exact paise values', () => {
    const failure = classifyPostFailure(new InsufficientBalanceError('KA-SB-1', 10_000n, 25_000n));
    expect(failure).toEqual({
      code: 'insufficient',
      availablePaise: 10_000n,
      requestedPaise: 25_000n,
    });
  });

  it('maps a closed account', () => {
    expect(classifyPostFailure(new AccountClosedError('KA-SB-1'))).toEqual({ code: 'closed' });
  });

  it('maps an unverified rules gate', () => {
    expect(classifyPostFailure(new RulesNotVerifiedError())).toEqual({ code: 'rules' });
  });

  it('maps a forbidden actor', () => {
    expect(classifyPostFailure(new ForbiddenError())).toEqual({ code: 'forbidden' });
  });

  it('falls back to the generic post failure for an unknown error', () => {
    expect(classifyPostFailure(new Error('connection reset'))).toEqual({ code: 'post' });
  });
});

describe('classifyReverseFailure', () => {
  it('maps an already reversed transaction', () => {
    expect(classifyReverseFailure(new TransactionAlreadyReversedError('tx-1'))).toBe('already');
  });

  it('maps a reversal of a correction row', () => {
    expect(classifyReverseFailure(new ReversalOfReversalError('tx-1'))).toBe('reversal');
  });

  it('maps a bad reason to the reason code', () => {
    expect(classifyReverseFailure(new ZodError([]))).toBe('reason');
  });

  it('maps a forbidden actor', () => {
    expect(classifyReverseFailure(new ForbiddenError())).toBe('forbidden');
  });

  it('falls back to the generic reverse failure for an unknown error', () => {
    expect(classifyReverseFailure(new Error('connection reset'))).toBe('reverse');
  });
});

describe('savingsFailureUrl', () => {
  function params(url: string): URLSearchParams {
    return new URL(url, 'http://localhost').searchParams;
  }

  it('keeps the typed amount and memo', () => {
    const url = savingsFailureUrl('/savings/accounts/abc', 'insufficient', {
      amount: '250',
      memo: 'Rent',
    });
    const search = params(url);
    expect(search.get('error')).toBe('insufficient');
    expect(search.get('amount')).toBe('250');
    expect(search.get('memo')).toBe('Rent');
    expect(search.has('available')).toBe(false);
    expect(search.has('requested')).toBe(false);
  });

  it('caps the amount at 50 characters and the memo at 500 characters', () => {
    const url = savingsFailureUrl('/savings/accounts/abc', 'post', {
      amount: 'a'.repeat(80),
      memo: 'm'.repeat(600),
    });
    const search = params(url);
    expect(search.get('amount')).toBe('a'.repeat(50));
    expect(search.get('memo')).toBe('m'.repeat(500));
  });

  it('encodes reserved characters in the preserved values', () => {
    const url = savingsFailureUrl('/savings/accounts/abc', 'post', {
      amount: '1&2',
      memo: 'Rent & fees',
    });
    expect(url).toContain('amount=1%262');
    expect(params(url).get('memo')).toBe('Rent & fees');
  });

  it('omits empty values and includes the paise pair only when supplied', () => {
    const empty = savingsFailureUrl('/savings/accounts/abc', 'rules', { amount: '', memo: '' });
    const search = params(empty);
    expect(search.has('amount')).toBe(false);
    expect(search.has('memo')).toBe(false);

    const withBalances = savingsFailureUrl('/savings/accounts/abc', 'insufficient', {}, {
      availablePaise: 10_000n,
      requestedPaise: 25_000n,
    });
    const balances = params(withBalances);
    expect(balances.get('available')).toBe('10000');
    expect(balances.get('requested')).toBe('25000');
  });
});
