import { and, asc, count, eq, gte, ilike, inArray, isNotNull, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import {
  branches,
  db,
  ledgerAccounts,
  ledgerEntries,
  members,
  savingAccounts,
  savingSchemes,
  savingTransactions,
  society,
  vouchers,
  type Db,
  type User,
} from '../../db';
import { appendAudit } from '../audit';
import { isUniqueViolation, uniqueViolationConstraint } from '../db/errors';
import { formatAccountNo } from '../ids';
import {
  ensureLedgerAccountInTx,
  postEntriesInTx,
  reverseVoucherInTx,
  VoucherAlreadyReversedError,
} from '../ledger/service';
import { getMember, type Member } from '../members/service';
import { authorizeActor, scopedBranchIds } from '../rbac/authorize';
import { assertBranchAccess, ForbiddenError } from '../rbac/guards';
import { PERMISSIONS, type Permission } from '../rbac/permissions';
import { assertTxAccess } from '../rbac/tx-access';
import { assertRulesVerifiedInTx } from '../rules/gate';
import { likePattern } from '../search';

export type SavingScheme = typeof savingSchemes.$inferSelect;
export type SavingAccount = typeof savingAccounts.$inferSelect;
export type SavingTransaction = typeof savingTransactions.$inferSelect;

/** Matches the member and audit list page size. */
export const SAVINGS_ACCOUNTS_PER_PAGE = 30;

/** Page size for the account transaction history. */
export const SAVINGS_TRANSACTIONS_PER_PAGE = 30;

/** Page size for the branch-scoped member picker on the account form. */
export const ELIGIBLE_MEMBERS_PER_PAGE = 30;

/** A sequence collision is retried a bounded number of times. */
const MAX_ACCOUNT_OPEN_ATTEMPTS = 3;

/** Shared validation for the account form and the service mutation. */
export const openAccountSchema = z.object({
  branchId: z.uuid(),
  memberId: z.uuid(),
  schemeId: z.uuid(),
});

export type OpenAccountInput = z.input<typeof openAccountSchema>;
export type ListAccountsQuery = { memberId?: string; page: number };

/** Shared validation for the deposit/withdrawal forms and service mutations. */
export const savingTransactionSchema = z.object({
  accountId: z.uuid(),
  paise: z.bigint().refine((value) => value > 0n, 'Amount must be a positive integer in paise'),
  memo: z.string().trim().max(500).optional(),
  requestId: z.uuid().optional(),
});
export type SavingTransactionInput = z.input<typeof savingTransactionSchema>;

/** Exact ledger codes seeded per branch; later branches are ensured on first post. */
const CASH_CODE = 'CASH';
const SAVINGS_LIABILITY_CODE = 'SAVINGS_LIABILITY';
const CASH_ACCOUNT = { code: CASH_CODE, name: 'Cash', type: 'asset' } as const;
const SAVINGS_LIABILITY_ACCOUNT = {
  code: SAVINGS_LIABILITY_CODE,
  name: 'Member savings liability',
  type: 'liability',
} as const;

export class InsufficientBalanceError extends Error {
  readonly balancePaise: bigint;
  readonly requestedPaise: bigint;

  constructor(accountNo: string, balancePaise: bigint, requestedPaise: bigint) {
    super(
      `Insufficient balance in ${accountNo}: ${balancePaise.toString()} paise available, ` +
        `${requestedPaise.toString()} paise requested`,
    );
    this.name = 'InsufficientBalanceError';
    this.balancePaise = balancePaise;
    this.requestedPaise = requestedPaise;
  }
}

export class AccountClosedError extends Error {
  constructor(accountNo: string) {
    super(`Savings account is closed: ${accountNo}`);
    this.name = 'AccountClosedError';
  }
}

export class DuplicateAccountNoError extends Error {
  constructor(accountNo: string) {
    super(`Account number already exists in this branch: ${accountNo}`);
    this.name = 'DuplicateAccountNoError';
  }
}

export class TransactionAlreadyReversedError extends Error {
  constructor(transactionId: string) {
    super(`Saving transaction has already been reversed: ${transactionId}`);
    this.name = 'TransactionAlreadyReversedError';
  }
}

/** A correction row is terminal: reversing it would rewrite history again. */
export class ReversalOfReversalError extends Error {
  constructor(transactionId: string) {
    super(`A correction row cannot be reversed: ${transactionId}`);
    this.name = 'ReversalOfReversalError';
  }
}

/** Code and rate rules shared by the schemes form and the service mutation. */
export const schemeSchema = z.object({
  branchId: z.uuid(),
  code: z
    .string()
    .trim()
    .min(1, 'Scheme code is required')
    .max(64)
    .regex(/^[A-Za-z0-9_-]+$/, 'Use letters, numbers, hyphens or underscores for the code'),
  name: z.string().trim().min(1, 'Scheme name is required').max(120),
  rateBps: z
    .number()
    .int('Rate must be a whole number of basis points')
    .min(0, 'Rate cannot be negative')
    .max(10000, 'Rate cannot exceed 10000 basis points'),
});

export type CreateSchemeInput = z.input<typeof schemeSchema>;

export class DuplicateSchemeCodeError extends Error {
  constructor(code: string) {
    super(`Saving scheme code already exists in this branch: ${code}`);
    this.name = 'DuplicateSchemeCodeError';
  }
}

/**
 * Create a scheme in one branch. Codes are unique within a branch; the insert
 * and its audit row share one transaction so a failure leaves no trace.
 */
export async function createScheme(
  input: CreateSchemeInput,
  actorId: string,
): Promise<SavingScheme> {
  const data = schemeSchema.parse(input);
  const actor = await authorizeActor(actorId, PERMISSIONS.SAVINGS_OPEN);
  assertBranchAccess(actor, data.branchId);

  return db.transaction(async (tx) => {
    const [tenant] = await tx.select({ id: society.id }).from(society).limit(1);
    if (!tenant) {
      throw new Error('A society must be configured before creating schemes');
    }
    const [branch] = await tx
      .select({ id: branches.id })
      .from(branches)
      .where(eq(branches.id, data.branchId))
      .limit(1);
    if (!branch) {
      throw new Error(`Branch not found: ${data.branchId}`);
    }
    const [duplicate] = await tx
      .select({ id: savingSchemes.id })
      .from(savingSchemes)
      .where(and(eq(savingSchemes.branchId, data.branchId), eq(savingSchemes.code, data.code)))
      .limit(1);
    if (duplicate) {
      throw new DuplicateSchemeCodeError(data.code);
    }

    let created: SavingScheme | undefined;
    try {
      [created] = await tx
        .insert(savingSchemes)
        .values({
          societyId: tenant.id,
          branchId: data.branchId,
          code: data.code,
          name: data.name,
          rateBps: data.rateBps,
        })
        .returning();
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new DuplicateSchemeCodeError(data.code);
      }
      throw error;
    }
    if (!created) {
      throw new Error('Saving scheme insert did not return a row');
    }

    await appendAudit(
      {
        actorId: actor.id,
        branchId: created.branchId,
        action: 'saving_scheme.create',
        entityType: 'saving_scheme',
        entityId: created.id,
        before: null,
        after: {
          branchId: created.branchId,
          code: created.code,
          name: created.name,
          rateBps: created.rateBps,
        },
      },
      tx,
    );
    return created;
  });
}

/** Read-only, branch-scoped list of schemes visible to the actor. */
export async function listSchemes(
  actorId: string,
  permission: Permission = PERMISSIONS.SAVINGS_VIEW,
): Promise<SavingScheme[]> {
  const actor = await authorizeActor(actorId, permission);
  const scope = scopedBranchIds(actor);
  if (scope?.length === 0) {
    return [];
  }
  return db
    .select()
    .from(savingSchemes)
    .where(scope ? inArray(savingSchemes.branchId, scope) : undefined)
    .orderBy(asc(savingSchemes.code), asc(savingSchemes.createdAt));
}

/** Allocate the next account sequence for a branch using its code as prefix. */
async function nextAccountNo(
  tx: Db,
  branchId: string,
  branchCode: string,
): Promise<string> {
  const existing = await tx
    .select({ accountNo: savingAccounts.accountNo })
    .from(savingAccounts)
    .where(eq(savingAccounts.branchId, branchId));
  // Account numbers are `<branch>-SB-<sequence>`; only rows in that exact
  // shape advance the sequence, so imported or legacy numbers never skew it.
  const prefix = `${branchCode}-SB-`;
  let last = 0;
  for (const row of existing) {
    if (!row.accountNo.startsWith(prefix)) {
      continue;
    }
    const suffix = row.accountNo.slice(prefix.length);
    if (/^\d+$/.test(suffix)) {
      last = Math.max(last, Number(suffix));
    }
  }
  return formatAccountNo(branchCode, last + 1);
}

/**
 * Open a zero-balance account for a member and scheme in the same branch.
 * Re-checks the member's branch scope and the scheme's branch inside one
 * transaction, so a rejected request leaves neither an account nor audit rows.
 * A sequence collision with a concurrent opener is retried in a fresh
 * transaction that re-reads the latest numbers.
 */
export async function openAccount(
  input: OpenAccountInput,
  actorId: string,
): Promise<SavingAccount> {
  const data = openAccountSchema.parse(input);
  const actor = await authorizeActor(actorId, PERMISSIONS.SAVINGS_OPEN);
  assertBranchAccess(actor, data.branchId);
  // getMember reloads the actor, requires savings.open, and refuses members in
  // branches the actor cannot reach.
  const member = await getMember(data.memberId, actorId, PERMISSIONS.SAVINGS_OPEN);

  let lastDuplicate: DuplicateAccountNoError | undefined;
  for (let attempt = 0; attempt < MAX_ACCOUNT_OPEN_ATTEMPTS; attempt += 1) {
    try {
      return await openAccountAttempt(data, actor, member);
    } catch (error) {
      if (!(error instanceof DuplicateAccountNoError)) {
        throw error;
      }
      lastDuplicate = error;
    }
  }
  throw lastDuplicate ?? new Error('Saving account could not be opened');
}

/** One transactional attempt; a duplicate number rolls the whole attempt back. */
async function openAccountAttempt(
  data: OpenAccountInput,
  actor: User,
  member: Member,
): Promise<SavingAccount> {
  return db.transaction(async (tx) => {
    const [branch] = await tx
      .select({ id: branches.id, code: branches.code })
      .from(branches)
      .where(eq(branches.id, data.branchId))
      .limit(1);
    if (!branch) {
      throw new Error(`Branch not found: ${data.branchId}`);
    }
    if (member.branchId !== data.branchId) {
      throw new ForbiddenError(`Member is not in branch: ${data.branchId}`);
    }
    const [scheme] = await tx
      .select({ id: savingSchemes.id, branchId: savingSchemes.branchId })
      .from(savingSchemes)
      .where(eq(savingSchemes.id, data.schemeId))
      .limit(1);
    if (!scheme) {
      throw new Error(`Saving scheme not found: ${data.schemeId}`);
    }
    assertBranchAccess(actor, scheme.branchId);
    if (scheme.branchId !== data.branchId) {
      throw new ForbiddenError(`Saving scheme is not in branch: ${data.branchId}`);
    }

    const accountNo = await nextAccountNo(tx, data.branchId, branch.code);
    let created: SavingAccount | undefined;
    try {
      [created] = await tx
        .insert(savingAccounts)
        .values({
          branchId: data.branchId,
          memberId: data.memberId,
          schemeId: data.schemeId,
          accountNo,
          status: 'active',
          balancePaise: 0n,
          openedOn: new Date().toISOString().slice(0, 10),
        })
        .returning();
    } catch (error) {
      if (isUniqueViolation(error)) {
        // Backstop for a concurrent open that took the same sequence number.
        throw new DuplicateAccountNoError(accountNo);
      }
      throw error;
    }
    if (!created) {
      throw new Error('Saving account insert did not return a row');
    }

    await appendAudit(
      {
        actorId: actor.id,
        branchId: created.branchId,
        action: 'saving_account.open',
        entityType: 'saving_account',
        entityId: created.id,
        before: null,
        after: {
          accountNo: created.accountNo,
          branchId: created.branchId,
          memberId: created.memberId,
          schemeId: created.schemeId,
          // JSONB cannot serialize a bigint; the ledger uses the same string form.
          balancePaise: created.balancePaise.toString(),
          openedOn: created.openedOn,
        },
      },
      tx,
    );
    return created;
  });
}

/** Read-only, branch-scoped, paginated account list. */
export async function listAccounts(
  query: ListAccountsQuery,
  actorId: string,
): Promise<{ rows: SavingAccount[]; total: number }> {
  const actor = await authorizeActor(actorId, PERMISSIONS.SAVINGS_VIEW);
  const scope = scopedBranchIds(actor);
  const filters: SQL[] = [];
  if (query.memberId) {
    const member = await getMember(query.memberId, actorId, PERMISSIONS.SAVINGS_VIEW);
    filters.push(eq(savingAccounts.memberId, member.id));
  } else if (scope?.length === 0) {
    return { rows: [], total: 0 };
  }
  if (scope) {
    filters.push(inArray(savingAccounts.branchId, scope));
  }
  const where = filters.length ? and(...filters) : undefined;
  const page = Number.isInteger(query.page) && query.page > 0 ? query.page : 1;

  const [{ value: total }] = await db
    .select({ value: count() })
    .from(savingAccounts)
    .where(where);
  const rows = await db
    .select()
    .from(savingAccounts)
    .where(where)
    .orderBy(asc(savingAccounts.accountNo))
    .limit(SAVINGS_ACCOUNTS_PER_PAGE)
    .offset((page - 1) * SAVINGS_ACCOUNTS_PER_PAGE);
  return { rows, total: Number(total) };
}

/** Read one account, refusing records in branches outside the actor's scope. */
export async function getAccount(id: string, actorId: string): Promise<SavingAccount> {
  const actor = await authorizeActor(actorId, PERMISSIONS.SAVINGS_VIEW);
  const [account] = await db
    .select()
    .from(savingAccounts)
    .where(eq(savingAccounts.id, id))
    .limit(1);
  if (!account) {
    throw new Error(`Saving account not found: ${id}`);
  }
  assertBranchAccess(actor, account.branchId);
  return account;
}

/**
 * Phase 1A verification gate. Read-only and test-only: it never runs in a
 * production flow and never repairs a balance. For every supplied account it
 * asserts that the cached `balancePaise` equals the signed sum of the
 * SAVINGS_LIABILITY entries on the vouchers linked to that account's
 * transactions (credits add, debits subtract, reversals append flipped entries).
 */
export async function assertSavingsBalancesReconciled(
  accounts: readonly SavingAccount[],
): Promise<void> {
  for (const account of accounts) {
    const transactions = await db
      .select({ voucherId: savingTransactions.voucherId })
      .from(savingTransactions)
      .where(eq(savingTransactions.accountId, account.id));
    const voucherIds = [...new Set(transactions.map((row) => row.voucherId))];
    let signedPaise = 0n;
    if (voucherIds.length > 0) {
      const entries = await db
        .select({ direction: ledgerEntries.direction, paise: ledgerEntries.paise })
        .from(ledgerEntries)
        .innerJoin(ledgerAccounts, eq(ledgerEntries.accountId, ledgerAccounts.id))
        .where(
          and(
            inArray(ledgerEntries.voucherId, voucherIds),
            eq(ledgerAccounts.code, SAVINGS_LIABILITY_CODE),
          ),
        );
      for (const entry of entries) {
        if (entry.direction === 'credit') {
          signedPaise += entry.paise;
        } else if (entry.direction === 'debit') {
          signedPaise -= entry.paise;
        } else {
          throw new Error(
            `Unexpected ledger direction "${entry.direction}" for savings account ${account.accountNo}`,
          );
        }
      }
    }
    if (signedPaise !== account.balancePaise) {
      throw new Error(
        `Savings account ${account.accountNo} does not reconcile: balance ${account.balancePaise} paise, ` +
          `voucher entries ${signedPaise} paise`,
      );
    }
  }
}

export type EligibleMember = { id: string; name: string; memberNo: string };

/**
 * Branch-scoped, searchable, paginated members for the account-opening picker.
 * Deliberately requires only `savings.open`, not `member.view`, and returns no
 * KYC or other member fields.
 */
export async function listEligibleMembers(
  query: { search?: string; page: number },
  actorId: string,
): Promise<{ rows: EligibleMember[]; total: number }> {
  const actor = await authorizeActor(actorId, PERMISSIONS.SAVINGS_OPEN);
  const scope = scopedBranchIds(actor);
  if (scope?.length === 0) {
    return { rows: [], total: 0 };
  }
  const filters: SQL[] = [];
  if (scope) {
    filters.push(inArray(members.branchId, scope));
  }
  const search = query.search?.trim();
  if (search) {
    const pattern = likePattern(search);
    const match = or(ilike(members.name, pattern), ilike(members.memberNo, pattern));
    if (match) {
      filters.push(match);
    }
  }
  const where = filters.length ? and(...filters) : undefined;
  const page = Number.isInteger(query.page) && query.page > 0 ? query.page : 1;

  const [{ value: total }] = await db
    .select({ value: count() })
    .from(members)
    .where(where);
  const rows = await db
    .select({ id: members.id, name: members.name, memberNo: members.memberNo })
    .from(members)
    .where(where)
    .orderBy(asc(members.memberNo))
    .limit(ELIGIBLE_MEMBERS_PER_PAGE)
    .offset((page - 1) * ELIGIBLE_MEMBERS_PER_PAGE);
  return { rows, total: Number(total) };
}

type MoneyMovement = 'deposit' | 'withdrawal';

/**
 * Resolve the two fixed posting accounts for a branch. Seed creates them for
 * branches that existed at startup; a branch created later is ensured here,
 * inside the posting transaction, so the unique (branch, code) index is the
 * only backstop needed against a concurrent first post.
 */
async function ensurePostingAccounts(
  tx: Db,
  branchId: string,
): Promise<{ cashId: string; liabilityId: string }> {
  const cash = await ensureLedgerAccountInTx(tx, branchId, CASH_ACCOUNT);
  const liability = await ensureLedgerAccountInTx(tx, branchId, SAVINGS_LIABILITY_ACCOUNT);
  return { cashId: cash.id, liabilityId: liability.id };
}

/**
 * Find the already-committed row for a posting token, scoped to its account.
 * Replays return the stored transaction id and the account's current balance,
 * so a retried form submission never posts the same money twice.
 */
async function findReplay(
  tx: Db,
  accountId: string,
  requestId: string,
): Promise<{ transactionId: string; balancePaise: bigint } | null> {
  const [row] = await tx
    .select({ id: savingTransactions.id, balancePaise: savingAccounts.balancePaise })
    .from(savingTransactions)
    .innerJoin(savingAccounts, eq(savingAccounts.id, savingTransactions.accountId))
    .where(
      and(
        eq(savingTransactions.accountId, accountId),
        eq(savingTransactions.requestId, requestId),
      ),
    )
    .limit(1);
  return row ? { transactionId: row.id, balancePaise: row.balancePaise } : null;
}

/** Replay a posting token after a concurrent duplicate lost the unique race. */
export async function replaySavingRequest(
  accountId: string,
  requestId: string,
): Promise<{ transactionId: string; balancePaise: bigint } | null> {
  return findReplay(db, accountId, requestId);
}

/**
 * Deposit and withdrawal share one atomic path: the gate, actor re-check,
 * balance check, voucher, transaction row, balance update and audit all live in
 * a single transaction. A refused movement therefore leaves zero rows behind.
 */
async function moveMoney(
  input: SavingTransactionInput,
  actorId: string,
  type: MoneyMovement,
): Promise<{ transactionId: string; balancePaise: bigint }> {
  // Parse before the transaction so the duplicate-key catch below can inspect
  // the request token even when the insert never returned a row.
  const data = savingTransactionSchema.parse(input);
  // Refresh grants before opening the transaction. PGlite runs queries from
  // the shared connection serially, so a cache refresh issued while the
  // transaction holds its advisory lock would deadlock against itself.
  const actor = await authorizeActor(actorId, PERMISSIONS.SAVINGS_TRANSACT);

  try {
    return await db.transaction(async (tx) => {
      // Every binding validation lives inside the same transaction as the writes.
      const [account] = await tx
        .select()
        .from(savingAccounts)
        .where(eq(savingAccounts.id, data.accountId))
        .limit(1);
      if (!account) {
        throw new Error(`Saving account not found: ${data.accountId}`);
      }

      // Re-authorize from the role_permissions/permissions and user_branches
      // rows read through this transaction. The cache refreshed before the
      // transaction is deliberately not trusted here: a grant or branch
      // assignment revoked in that window must stop this posting. This is a
      // read, so it runs before the go-live gate.
      await assertTxAccess(tx, actor.id, PERMISSIONS.SAVINGS_TRANSACT, account.branchId);

      // The branch-aware go-live gate runs before any write in the transaction,
      // including before the idempotent replay short-circuit below, so a retry
      // can never be served while the gate is closed.
      await assertRulesVerifiedInTx(tx, account.branchId);

      // A retried submission returns the already-committed movement without
      // writing another voucher, row, balance change or audit entry. The gate
      // has already re-run for this branch above, so the replay only short-
      // circuits the write path, never the authorization.
      if (data.requestId) {
        const replay = await findReplay(tx, account.id, data.requestId);
        if (replay) {
          return replay;
        }
      }

      if (account.status !== 'active') {
        throw new AccountClosedError(account.accountNo);
      }
      if (type === 'withdrawal' && account.balancePaise < data.paise) {
        throw new InsufficientBalanceError(account.accountNo, account.balancePaise, data.paise);
      }

      const label = type === 'deposit' ? 'Deposit' : 'Withdrawal';
      const memo = data.memo
        ? `${label} ${account.accountNo}: ${data.memo}`.slice(0, 500)
        : `${label} ${account.accountNo}`.slice(0, 500);
      const { cashId, liabilityId } = await ensurePostingAccounts(tx, account.branchId);
      const { voucherId } = await postEntriesInTx(tx, {
        branchId: account.branchId,
        memo,
        actorId: actor.id,
        entries: [
          {
            accountId: type === 'deposit' ? cashId : liabilityId,
            direction: 'debit',
            paise: data.paise,
          },
          {
            accountId: type === 'deposit' ? liabilityId : cashId,
            direction: 'credit',
            paise: data.paise,
          },
        ],
      });

      const [transaction] = await tx
        .insert(savingTransactions)
        .values({
          branchId: account.branchId,
          accountId: account.id,
          voucherId,
          type,
          paise: data.paise,
          actorId: actor.id,
          requestId: data.requestId ?? null,
        })
        .returning();
      if (!transaction) {
        throw new Error('Saving transaction insert did not return a row');
      }

      // Re-check status at write time: the account read above is a snapshot and
      // a close can land between that read and this UPDATE. A zero-row update
      // rolls back the voucher, transaction row and audit written above.
      const predicates = [eq(savingAccounts.id, account.id), eq(savingAccounts.status, 'active')];
      if (type === 'withdrawal') {
        predicates.push(gte(savingAccounts.balancePaise, data.paise));
      }
      const [updated] = await tx
        .update(savingAccounts)
        .set({
          balancePaise:
            type === 'deposit'
              ? sql`${savingAccounts.balancePaise} + ${data.paise}`
              : sql`${savingAccounts.balancePaise} - ${data.paise}`,
          updatedAt: new Date(),
        })
        .where(and(...predicates))
        .returning({ balancePaise: savingAccounts.balancePaise });
      if (!updated) {
        const [current] = await tx
          .select({ status: savingAccounts.status, balancePaise: savingAccounts.balancePaise })
          .from(savingAccounts)
          .where(eq(savingAccounts.id, account.id))
          .limit(1);
        if (!current) {
          throw new Error(`Saving account not found: ${account.id}`);
        }
        if (current.status !== 'active') {
          throw new AccountClosedError(account.accountNo);
        }
        // A concurrent withdrawal took the balance between the read and update.
        throw new InsufficientBalanceError(account.accountNo, current.balancePaise, data.paise);
      }

      await appendAudit(
        {
          actorId: actor.id,
          branchId: account.branchId,
          action: `saving_transaction.${type}`,
          entityType: 'saving_transaction',
          entityId: transaction.id,
          before: { balancePaise: account.balancePaise.toString() },
          after: {
            accountNo: account.accountNo,
            type,
            paise: data.paise.toString(),
            balancePaise: updated.balancePaise.toString(),
            voucherId,
          },
        },
        tx,
      );

      return { transactionId: transaction.id, balancePaise: updated.balancePaise };
    });
  } catch (error) {
    // A concurrent duplicate lost the partial unique race. Its voucher, row,
    // balance change and audit rolled back together; return the winner's row.
    if (
      data.requestId &&
      uniqueViolationConstraint(error) === 'saving_transactions_account_request_unique'
    ) {
      const replay = await replaySavingRequest(data.accountId, data.requestId);
      if (replay) {
        return replay;
      }
    }
    throw error;
  }
}

/** Deposit cash into a member savings account in one atomic posting. */
export function deposit(
  input: SavingTransactionInput,
  actorId: string,
): Promise<{ transactionId: string; balancePaise: bigint }> {
  return moveMoney(input, actorId, 'deposit');
}

/** Withdraw cash from a member savings account in one atomic posting. */
export function withdraw(
  input: SavingTransactionInput,
  actorId: string,
): Promise<{ transactionId: string; balancePaise: bigint }> {
  return moveMoney(input, actorId, 'withdrawal');
}

/** A reversal reason is required and bounded, exactly like a voucher reversal. */
const reverseReasonSchema = z.string().trim().min(1, 'Reason is required').max(500);

/**
 * Balance effect of a stored row: a deposit credits the savings balance, a
 * withdrawal debits it, and a correction row already carries its signed
 * effect. The reversal row itself always stores `-original.paise`; restoring
 * the balance needs the inverse of this effect.
 */
function balanceEffect(transaction: SavingTransaction): bigint {
  return transaction.type === 'withdrawal' ? -transaction.paise : transaction.paise;
}

/** A transaction row plus its voucher memo, as shown in the account history. */
export type SavingTransactionRow = SavingTransaction & { memo: string | null };

/** Read-only, branch-scoped transaction history for one account, oldest first. */
export async function listTransactions(
  accountId: string,
  actorId: string,
  page = 1,
): Promise<{ rows: SavingTransactionRow[]; total: number }> {
  // getAccount re-authorizes with savings.view and enforces branch scope.
  const account = await getAccount(accountId, actorId);
  const currentPage = Number.isInteger(page) && page > 0 ? page : 1;
  const where = eq(savingTransactions.accountId, account.id);

  const [{ value: total }] = await db
    .select({ value: count() })
    .from(savingTransactions)
    .where(where);
  const rows = await db
    .select({ transaction: savingTransactions, memo: vouchers.memo })
    .from(savingTransactions)
    .innerJoin(vouchers, eq(savingTransactions.voucherId, vouchers.id))
    .where(where)
    .orderBy(asc(savingTransactions.createdAt), asc(savingTransactions.id))
    .limit(SAVINGS_TRANSACTIONS_PER_PAGE)
    .offset((currentPage - 1) * SAVINGS_TRANSACTIONS_PER_PAGE);
  return {
    rows: rows.map(({ transaction, memo }) => ({ ...transaction, memo })),
    total: Number(total),
  };
}

/**
 * Original voucher id to the reversal transaction and its reason. The detail
 * page uses this to label corrections and hide a second reverse action.
 */
export async function listTransactionReversals(
  accountId: string,
  actorId: string,
): Promise<Record<string, { id: string; reason: string }>> {
  const account = await getAccount(accountId, actorId);
  const rows = await db
    .select({
      originalVoucherId: vouchers.reversalOf,
      reversalId: savingTransactions.id,
      reason: savingTransactions.reason,
    })
    .from(savingTransactions)
    .innerJoin(vouchers, eq(savingTransactions.voucherId, vouchers.id))
    .where(
      and(
        eq(savingTransactions.accountId, account.id),
        eq(savingTransactions.type, 'reversal'),
        isNotNull(vouchers.reversalOf),
      ),
    );
  return Object.fromEntries(
    rows.map((row) => [row.originalVoucherId!, { id: row.reversalId, reason: row.reason ?? '' }]),
  );
}

/**
 * Reverse a posted savings movement by appending a new voucher and a negated
 * savings transaction in ONE transaction. The original voucher, entries and
 * savings row are only read; the cached balance is restored with a guarded
 * update. Any failure rolls the reversal voucher, row and audit back together.
 */
export async function reverseSavingTransaction(
  transactionId: string,
  reason: string,
  actorId: string,
): Promise<{ transactionId: string }> {
  const validatedReason = reverseReasonSchema.parse(reason);
  // Refresh grants before opening the transaction: PGlite runs queries from
  // the shared connection serially, so a refresh inside would deadlock.
  const actor = await authorizeActor(actorId, PERMISSIONS.SAVINGS_REVERSE);

  return db.transaction(async (tx) => {
    const [original] = await tx
      .select()
      .from(savingTransactions)
      .where(eq(savingTransactions.id, transactionId))
      .limit(1);
    if (!original) {
      throw new Error(`Saving transaction not found: ${transactionId}`);
    }
    if (original.type === 'reversal') {
      throw new ReversalOfReversalError(original.id);
    }
    const [account] = await tx
      .select()
      .from(savingAccounts)
      .where(eq(savingAccounts.id, original.accountId))
      .limit(1);
    if (!account) {
      throw new Error(`Saving account not found: ${original.accountId}`);
    }
    if (original.branchId !== account.branchId) {
      throw new ForbiddenError(`Saving transaction is not in the account's branch: ${transactionId}`);
    }

    // A reversal changes balances too: the branch-aware gate must pass before
    // the first write, just as it does for a deposit or withdrawal.
    await assertRulesVerifiedInTx(tx, account.branchId);
    // Reversal changes balances too, so it re-authorizes from the fresh
    // transaction-local grant and branch rows rather than the pre-tx cache.
    await assertTxAccess(tx, actor.id, PERMISSIONS.SAVINGS_REVERSE, account.branchId);

    const [existing] = await tx
      .select({ id: vouchers.id })
      .from(vouchers)
      .where(eq(vouchers.reversalOf, original.voucherId))
      .limit(1);
    if (existing) {
      throw new TransactionAlreadyReversedError(original.id);
    }

    // The appended row negates the original amount; the balance change is the
    // inverse of the original's effect (a withdrawal reversal credits back).
    const reversalPaise = -original.paise;
    const balanceDelta = -balanceEffect(original);
    let reversalVoucherId: string;
    try {
      ({ voucherId: reversalVoucherId } = await reverseVoucherInTx(
        tx,
        original.voucherId,
        validatedReason,
        actor.id,
      ));
    } catch (error) {
      // The seam's unique (reversal_of) index is the concurrent backstop.
      if (error instanceof VoucherAlreadyReversedError) {
        throw new TransactionAlreadyReversedError(original.id);
      }
      throw error;
    }

    const [reversal] = await tx
      .insert(savingTransactions)
      .values({
        branchId: account.branchId,
        accountId: account.id,
        voucherId: reversalVoucherId,
        type: 'reversal',
        paise: reversalPaise,
        actorId: actor.id,
        reason: validatedReason,
      })
      .returning();
    if (!reversal) {
      throw new Error('Saving reversal transaction insert did not return a row');
    }

    // A deposit reversal debits the account, so guard against driving the
    // cached balance below zero. A withdrawal reversal only credits it.
    const predicates = [eq(savingAccounts.id, account.id)];
    if (balanceDelta < 0n) {
      predicates.push(gte(savingAccounts.balancePaise, -balanceDelta));
    }
    const [updated] = await tx
      .update(savingAccounts)
      .set({
        balancePaise: sql`${savingAccounts.balancePaise} + ${balanceDelta}`,
        updatedAt: new Date(),
      })
      .where(and(...predicates))
      .returning({ balancePaise: savingAccounts.balancePaise });
    if (!updated) {
      const [current] = await tx
        .select({ balancePaise: savingAccounts.balancePaise })
        .from(savingAccounts)
        .where(eq(savingAccounts.id, account.id))
        .limit(1);
      if (!current) {
        throw new Error(`Saving account not found: ${account.id}`);
      }
      throw new InsufficientBalanceError(account.accountNo, current.balancePaise, -balanceDelta);
    }

    await appendAudit(
      {
        actorId: actor.id,
        branchId: account.branchId,
        action: 'saving_transaction.reversal',
        entityType: 'saving_transaction',
        entityId: reversal.id,
        before: { balancePaise: account.balancePaise.toString() },
        after: {
          accountNo: account.accountNo,
          type: 'reversal',
          paise: reversal.paise.toString(),
          balancePaise: updated.balancePaise.toString(),
          originalTransactionId: original.id,
          originalVoucherId: original.voucherId,
          voucherId: reversalVoucherId,
          reason: validatedReason,
        },
      },
      tx,
    );

    return { transactionId: reversal.id };
  });
}
