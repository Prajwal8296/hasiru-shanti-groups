import { randomUUID } from 'node:crypto';
import { and, asc, eq, inArray } from 'drizzle-orm';
import {
  db,
  ledgerAccounts,
  ledgerEntries,
  vouchers,
  type Db,
} from '../../db';
import { appendAudit } from '../audit';
import { todayInIndia } from '../dates';
import { isUniqueViolation, uniqueViolationConstraint } from '../db/errors';
import { addPaise } from '../money';
import { authorizeActor, scopedBranchIds } from '../rbac/authorize';
import { assertBranchAccess } from '../rbac/guards';
import { PERMISSIONS, type Permission } from '../rbac/permissions';
import { assertTxAccess } from '../rbac/tx-access';
import { assertRulesVerifiedInTx } from '../rules/gate';
import {
  ledgerAccountSchema,
  postEntriesSchema,
  reverseVoucherSchema,
  type CreateLedgerAccountInput,
  type LedgerAccount,
  type PostEntriesInput,
} from './schema';

export {
  entrySchema,
  ledgerAccountSchema,
  postEntriesSchema,
  reverseVoucherSchema,
  LEDGER_ACCOUNT_TYPES,
  type LedgerAccount,
  type LedgerEntry,
  type Voucher,
} from './schema';

/**
 * Posting is the only way to change ledger balances. A voucher is written once
 * with balanced debit/credit entries; corrections are new reversing vouchers,
 * never edits or deletes. Audit rows share the posting transaction.
 */

export class UnbalancedVoucherError extends Error {
  readonly debits: bigint;
  readonly credits: bigint;

  constructor(debits: bigint, credits: bigint) {
    super(
      `Unbalanced voucher: debits ${debits.toString()} paise, credits ${credits.toString()} paise`,
    );
    this.name = 'UnbalancedVoucherError';
    this.debits = debits;
    this.credits = credits;
  }
}

export class DuplicateVoucherNoError extends Error {
  constructor(voucherNo: string) {
    super(`Voucher number already exists: ${voucherNo}`);
    this.name = 'DuplicateVoucherNoError';
  }
}

export class DuplicateAccountCodeError extends Error {
  constructor(code: string) {
    super(`Ledger account code already exists in this branch: ${code}`);
    this.name = 'DuplicateAccountCodeError';
  }
}

export class UnknownAccountError extends Error {
  constructor(accountId: string) {
    super(`Unknown, inactive or out-of-branch ledger account: ${accountId}`);
    this.name = 'UnknownAccountError';
  }
}

export class VoucherNotFoundError extends Error {
  constructor(voucherId: string) {
    super(`Voucher not found: ${voucherId}`);
    this.name = 'VoucherNotFoundError';
  }
}

export class VoucherAlreadyReversedError extends Error {
  constructor(voucherId: string) {
    super(`Voucher has already been reversed: ${voucherId}`);
    this.name = 'VoucherAlreadyReversedError';
  }
}

/** Voucher numbers carry the IST calendar day, matching every displayed date. */
export function voucherNoFor(date: Date): string {
  const day = todayInIndia(date).replace(/-/g, '');
  return `V-${day}-${randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase()}`;
}

function generateVoucherNo(): string {
  return voucherNoFor(new Date());
}

function paiseString(value: bigint): string {
  return value.toString();
}

/** Create a coded account in one branch. Codes are unique within that branch. */
export async function createLedgerAccount(
  input: CreateLedgerAccountInput,
  actorId: string,
): Promise<LedgerAccount> {
  const data = ledgerAccountSchema.parse(input);
  const actor = await authorizeActor(actorId, PERMISSIONS.LEDGER_POST);
  assertBranchAccess(actor, data.branchId);

  return db.transaction(async (tx) => {
    let created: LedgerAccount | undefined;
    try {
      [created] = await tx
        .insert(ledgerAccounts)
        .values({
          branchId: data.branchId,
          code: data.code,
          name: data.name,
          type: data.type,
        })
        .returning();
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new DuplicateAccountCodeError(data.code);
      }
      throw error;
    }
    if (!created) {
      throw new Error('Ledger account insert did not return a row');
    }
    await appendAudit(
      {
        actorId: actor.id,
        branchId: created.branchId,
        action: 'ledger_account.create',
        entityType: 'ledger_account',
        entityId: created.id,
        before: null,
        after: {
          code: created.code,
          name: created.name,
          type: created.type,
          branchId: created.branchId,
        },
      },
      tx,
    );
    return created;
  });
}

export type LedgerAccountSpec = {
  code: string;
  name: string;
  type: 'asset' | 'liability' | 'equity' | 'income' | 'expense';
};

/**
 * Resolve a fixed posting account for a branch using the caller's transaction.
 * Seed creates the well-known accounts for branches that existed at startup; a
 * branch created later is ensured here, inside the posting transaction, so the
 * unique (branch, code) index is the only backstop needed against a concurrent
 * first post. Inactive accounts fail closed rather than silently reposting.
 */
export async function ensureLedgerAccountInTx(
  tx: Db,
  branchId: string,
  spec: LedgerAccountSpec,
): Promise<{ id: string; isActive: boolean }> {
  const where = and(eq(ledgerAccounts.branchId, branchId), eq(ledgerAccounts.code, spec.code));
  let [account] = await tx
    .select({ id: ledgerAccounts.id, isActive: ledgerAccounts.isActive })
    .from(ledgerAccounts)
    .where(where)
    .limit(1);
  if (!account) {
    try {
      [account] = await tx
        .insert(ledgerAccounts)
        .values({ branchId, ...spec })
        .onConflictDoNothing()
        .returning({ id: ledgerAccounts.id, isActive: ledgerAccounts.isActive });
    } catch (error) {
      if (!isUniqueViolation(error)) {
        throw error;
      }
    }
    if (!account) {
      [account] = await tx
        .select({ id: ledgerAccounts.id, isActive: ledgerAccounts.isActive })
        .from(ledgerAccounts)
        .where(where)
        .limit(1);
    }
  }
  if (!account) {
    throw new Error(`Ledger account not found: ${spec.code}`);
  }
  if (!account.isActive) {
    throw new Error(`Ledger account is inactive: ${spec.code}`);
  }
  return account;
}

/** Read-only, branch-scoped chart of accounts. */
export async function listLedgerAccounts(actorId: string): Promise<LedgerAccount[]> {
  const actor = await authorizeActor(actorId, PERMISSIONS.LEDGER_VIEW);
  const scope = scopedBranchIds(actor);
  if (scope && scope.length === 0) {
    return [];
  }
  return db
    .select()
    .from(ledgerAccounts)
    .where(scope ? inArray(ledgerAccounts.branchId, scope) : undefined)
    .orderBy(asc(ledgerAccounts.code), asc(ledgerAccounts.createdAt));
}

/** Input for a posting performed on a transaction owned by the caller. */
export type PostEntriesInTxInput = {
  branchId: string;
  memo: string;
  actorId: string;
  entries: Array<{
    accountId: string;
    direction: 'debit' | 'credit';
    paise: bigint;
  }>;
  /** Optional caller-supplied key; a number is generated when omitted. */
  voucherNo?: string;
};

/**
 * Post a balanced voucher using the caller's transaction handle. The caller
 * owns authorization and the go-live gate; this seam owns the balance check,
 * every insert and the audit row, so a failure leaves zero rows behind.
 */
export async function postEntriesInTx(
  tx: Db,
  input: PostEntriesInTxInput,
): Promise<{ voucherId: string }> {
  const data = postEntriesSchema.parse(input);

  let debits = 0n;
  let credits = 0n;
  for (const entry of data.entries) {
    if (entry.direction === 'debit') {
      debits = addPaise(debits, entry.paise);
    } else {
      credits = addPaise(credits, entry.paise);
    }
  }
  if (debits !== credits) {
    throw new UnbalancedVoucherError(debits, credits);
  }

  const ids = [...new Set(data.entries.map((entry) => entry.accountId))];
  const accounts = await tx
    .select({ id: ledgerAccounts.id, branchId: ledgerAccounts.branchId, isActive: ledgerAccounts.isActive })
    .from(ledgerAccounts)
    .where(inArray(ledgerAccounts.id, ids));
  const byId = new Map(accounts.map((account) => [account.id, account]));
  for (const entry of data.entries) {
    const account = byId.get(entry.accountId);
    if (!account || !account.isActive || account.branchId !== data.branchId) {
      throw new UnknownAccountError(entry.accountId);
    }
  }

  const voucherNo = data.voucherNo ?? generateVoucherNo();
  let voucher: { id: string } | undefined;
  try {
    [voucher] = await tx
      .insert(vouchers)
      .values({
        branchId: data.branchId,
        voucherNo,
        memo: data.memo,
        actorId: data.actorId,
      })
      .returning({ id: vouchers.id });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new DuplicateVoucherNoError(voucherNo);
    }
    throw error;
  }
  if (!voucher) {
    throw new Error('Voucher insert did not return a row');
  }

  await tx.insert(ledgerEntries).values(
    data.entries.map((entry) => ({
      branchId: data.branchId,
      voucherId: voucher.id,
      accountId: entry.accountId,
      direction: entry.direction,
      paise: entry.paise,
      memo: data.memo,
    })),
  );
  await appendAudit(
    {
      actorId: data.actorId,
      branchId: data.branchId,
      action: 'voucher.post',
      entityType: 'voucher',
      entityId: voucher.id,
      before: null,
      after: {
        voucherNo,
        memo: data.memo,
        debits: paiseString(debits),
        credits: paiseString(credits),
        entryCount: data.entries.length,
      },
    },
    tx,
  );
  return { voucherId: voucher.id };
}

/**
 * Post a balanced voucher atomically. The balance check, all inserts and the
 * audit append happen in ONE transaction: any failure leaves zero rows behind.
 * Amounts are integer paise summed with `addPaise`, so no rounding occurs.
 */
export async function postEntries(
  input: PostEntriesInput,
  actorId: string,
): Promise<{ voucherId: string }> {
  const data = postEntriesSchema.parse(input);
  const actor = await authorizeActor(actorId, PERMISSIONS.LEDGER_POST);
  assertBranchAccess(actor, data.branchId);

  return db.transaction(async (tx) => {
    // A grant or branch assignment revoked after the pre-transaction refresh
    // must stop this posting: re-read them through the transaction first.
    await assertTxAccess(tx, actor.id, PERMISSIONS.LEDGER_POST, data.branchId);
    // No writes happen before the branch-aware go-live gate passes.
    await assertRulesVerifiedInTx(tx, data.branchId);
    return postEntriesInTx(tx, { ...data, actorId: actor.id });
  });
}

/**
 * Reverse a posted voucher using the caller's transaction handle. The caller
 * owns authorization, branch access and the go-live gate; this seam reads the
 * original through tx and appends a new voucher with flipped entries. The
 * original voucher and entries are only read, never updated or deleted.
 */
export async function reverseVoucherInTx(
  tx: Db,
  voucherId: string,
  reason: string,
  actorId: string,
): Promise<{ voucherId: string }> {
  const data = reverseVoucherSchema.parse({ voucherId, reason });

  const [original] = await tx
    .select()
    .from(vouchers)
    .where(eq(vouchers.id, data.voucherId))
    .limit(1);
  if (!original) {
    throw new VoucherNotFoundError(data.voucherId);
  }
  const [existing] = await tx
    .select({ id: vouchers.id })
    .from(vouchers)
    .where(eq(vouchers.reversalOf, original.id))
    .limit(1);
  if (existing) {
    throw new VoucherAlreadyReversedError(original.id);
  }
  const originalEntries = await tx
    .select()
    .from(ledgerEntries)
    .where(eq(ledgerEntries.voucherId, original.id))
    .orderBy(asc(ledgerEntries.createdAt), asc(ledgerEntries.id));
  if (originalEntries.length === 0) {
    throw new Error('Voucher has no entries to reverse');
  }

  const voucherNo = generateVoucherNo();
  let reversal: { id: string } | undefined;
  try {
    [reversal] = await tx
      .insert(vouchers)
      .values({
        branchId: original.branchId,
        voucherNo,
        memo: `Reversal of ${original.voucherNo ?? original.id}: ${data.reason}`.slice(0, 500),
        actorId,
        reversalOf: original.id,
      })
      .returning({ id: vouchers.id });
  } catch (error) {
    if (isUniqueViolation(error)) {
      if (uniqueViolationConstraint(error) === 'vouchers_reversal_of_unique') {
        throw new VoucherAlreadyReversedError(original.id);
      }
      throw new DuplicateVoucherNoError(voucherNo);
    }
    throw error;
  }
  if (!reversal) {
    throw new Error('Reversal voucher insert did not return a row');
  }

  await tx.insert(ledgerEntries).values(
    originalEntries.map((entry) => ({
      branchId: original.branchId,
      voucherId: reversal.id,
      accountId: entry.accountId,
      direction: entry.direction === 'debit' ? 'credit' : 'debit',
      paise: entry.paise,
      memo: `Reversal: ${data.reason}`.slice(0, 500),
    })),
  );
  await appendAudit(
    {
      actorId,
      branchId: original.branchId,
      action: 'voucher.reverse',
      entityType: 'voucher',
      entityId: reversal.id,
      before: { originalVoucherId: original.id, reason: data.reason },
      after: {
        voucherNo,
        reversalOf: original.id,
        entryCount: originalEntries.length,
        paise: originalEntries.map((entry) => paiseString(entry.paise)),
      },
    },
    tx,
  );
  return { voucherId: reversal.id };
}

/**
 * Reverse a posted voucher by appending a new voucher with flipped entries.
 * The original voucher and entries are only read, never updated or deleted.
 */
export async function reverseVoucher(
  voucherId: string,
  reason: string,
  actorId: string,
): Promise<{ voucherId: string }> {
  const data = reverseVoucherSchema.parse({ voucherId, reason });
  const actor = await authorizeActor(actorId, PERMISSIONS.LEDGER_REVERSE);
  const [original] = await db
    .select()
    .from(vouchers)
    .where(eq(vouchers.id, data.voucherId))
    .limit(1);
  if (!original) {
    throw new VoucherNotFoundError(data.voucherId);
  }
  assertBranchAccess(actor, original.branchId);

  return db.transaction(async (tx) => {
    // Re-read the grant through the transaction: a revocation between the
    // refresh above and this write must still stop the reversal.
    await assertTxAccess(tx, actor.id, PERMISSIONS.LEDGER_REVERSE, original.branchId);
    // A reversal changes balances too: it must pass the same live gate as a
    // posting, inside the transaction and before any write.
    await assertRulesVerifiedInTx(tx, original.branchId);
    return reverseVoucherInTx(tx, data.voucherId, data.reason, actor.id);
  });
}
