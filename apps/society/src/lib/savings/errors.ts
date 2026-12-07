import { ZodError } from 'zod';
import { ForbiddenError } from '../rbac/guards';
import { RulesNotVerifiedError } from '../rules/gate';
import {
  AccountClosedError,
  InsufficientBalanceError,
  ReversalOfReversalError,
  TransactionAlreadyReversedError,
} from './service';

export type SavingsPostFailure =
  | { code: 'insufficient'; availablePaise: bigint; requestedPaise: bigint }
  | { code: 'closed' | 'rules' | 'forbidden' | 'post' };

export function classifyPostFailure(error: unknown): SavingsPostFailure {
  if (error instanceof InsufficientBalanceError) {
    return {
      code: 'insufficient',
      availablePaise: error.balancePaise,
      requestedPaise: error.requestedPaise,
    };
  }
  if (error instanceof AccountClosedError) return { code: 'closed' };
  if (error instanceof RulesNotVerifiedError) return { code: 'rules' };
  if (error instanceof ForbiddenError) return { code: 'forbidden' };
  return { code: 'post' };
}

export type SavingsReverseFailure = 'already' | 'reversal' | 'reason' | 'forbidden' | 'reverse';

export function classifyReverseFailure(error: unknown): SavingsReverseFailure {
  if (error instanceof TransactionAlreadyReversedError) return 'already';
  if (error instanceof ReversalOfReversalError) return 'reversal';
  if (error instanceof ZodError) return 'reason';
  if (error instanceof ForbiddenError) return 'forbidden';
  return 'reverse';
}

/** Build a redirect that keeps the typed amount/memo, capped for a safe URL. */
export function savingsFailureUrl(
  basePath: string,
  code: string,
  input: { amount?: string; memo?: string },
  extra?: { availablePaise?: bigint; requestedPaise?: bigint },
): string {
  const params = new URLSearchParams({ error: code });
  if (input.amount) {
    params.set('amount', input.amount.slice(0, 50));
  }
  if (input.memo) {
    params.set('memo', input.memo.slice(0, 500));
  }
  if (extra?.availablePaise !== undefined) {
    params.set('available', extra.availablePaise.toString());
  }
  if (extra?.requestedPaise !== undefined) {
    params.set('requested', extra.requestedPaise.toString());
  }
  return `${basePath}?${params.toString()}`;
}
