import { z } from 'zod';
import { ledgerAccounts, ledgerEntries, vouchers } from '../../db/schema';

export type LedgerAccount = typeof ledgerAccounts.$inferSelect;
export type Voucher = typeof vouchers.$inferSelect;
export type LedgerEntry = typeof ledgerEntries.$inferSelect;

/** The five account classes recognised by the chart of accounts. */
export const LEDGER_ACCOUNT_TYPES = [
  'asset',
  'liability',
  'equity',
  'income',
  'expense',
] as const;

/** Codes are short, human-readable identifiers unique within a branch. */
const codeSchema = z
  .string()
  .trim()
  .min(1, 'Code is required')
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/, 'Use letters, numbers, hyphens or underscores for the code');

export const ledgerAccountSchema = z.object({
  code: codeSchema,
  name: z.string().trim().min(1, 'Name is required').max(120),
  type: z.enum(LEDGER_ACCOUNT_TYPES),
  branchId: z.uuid(),
});

export type CreateLedgerAccountInput = z.input<typeof ledgerAccountSchema>;

/** Service amounts are integer paise; zero and negative postings are invalid. */
const paiseSchema = z
  .bigint()
  .refine((value) => value > 0n, 'Amount must be a positive integer in paise');

export const entrySchema = z.object({
  accountId: z.uuid(),
  direction: z.enum(['debit', 'credit']),
  paise: paiseSchema,
});

export const postEntriesSchema = z.object({
  branchId: z.uuid(),
  memo: z.string().trim().min(1, 'Memo is required').max(500),
  actorId: z.uuid(),
  /**
   * Optional caller-supplied reference number (also an idempotency key). The
   * service generates one when omitted; uniqueness is enforced by the database.
   */
  voucherNo: codeSchema.optional(),
  entries: z.array(entrySchema).min(2, 'A voucher needs at least two entries'),
});

export type PostEntriesInput = z.input<typeof postEntriesSchema>;

export const reverseVoucherSchema = z.object({
  voucherId: z.uuid(),
  reason: z.string().trim().min(1, 'Reason is required').max(500),
});

export type ReverseVoucherInput = z.input<typeof reverseVoucherSchema>;
