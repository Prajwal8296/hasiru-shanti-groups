import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  auditLogs,
  branches,
  db,
  ledgerAccounts,
  ledgerEntries,
  permissions,
  rolePermissions,
  roles,
  ruleConfigs,
  society,
  userBranches,
  users,
  vouchers,
} from '../../src/db';
import { appendAudit } from '../../src/lib/audit';
import {
  createLedgerAccount,
  DuplicateAccountCodeError,
  DuplicateVoucherNoError,
  listLedgerAccounts,
  postEntries,
  postEntriesInTx,
  reverseVoucher,
  reverseVoucherInTx,
  UnbalancedVoucherError,
  UnknownAccountError,
  VoucherAlreadyReversedError,
  VoucherNotFoundError,
  voucherNoFor,
} from '../../src/lib/ledger/service';
import { ForbiddenError, invalidatePermissionCache } from '../../src/lib/rbac/guards';
import { PERMISSIONS } from '../../src/lib/rbac/permissions';
import { assertTxAccess } from '../../src/lib/rbac/tx-access';
import {
  RulesNotVerifiedError,
  saveRules,
  verifyRules,
} from '../../src/lib/rules/gate';
import { createTestDb } from '../helpers/db';

let closeDb: () => Promise<void>;
let karnataka: string;
let maharashtra: string;
let posterId: string;
let viewerId: string;
let outsiderId: string;

const VIEW = PERMISSIONS.LEDGER_VIEW;
const POST = PERMISSIONS.LEDGER_POST;
const REVERSE = PERMISSIONS.LEDGER_REVERSE;

/**
 * Spy on the transaction-local authorization seam so a test can revoke a
 * grant after the pre-transaction refresh. The real guard is the default.
 */
vi.mock('../../src/lib/rbac/tx-access', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/lib/rbac/tx-access')>();
  return { ...actual, assertTxAccess: vi.fn(actual.assertTxAccess) };
});

async function createRole(name: string, keys: readonly string[]): Promise<string> {
  const [role] = await db.insert(roles).values({ name }).returning();
  for (const key of keys) {
    let [permission] = await db
      .select()
      .from(permissions)
      .where(eq(permissions.key, key))
      .limit(1);
    if (!permission) {
      [permission] = await db.insert(permissions).values({ key }).returning();
    }
    await db
      .insert(rolePermissions)
      .values({ roleId: role!.id, permissionId: permission!.id })
      .onConflictDoNothing();
  }
  return role!.id;
}

async function createActor(roleId: string, branchIds: string[] = []): Promise<string> {
  const [actor] = await db
    .insert(users)
    .values({
      email: `${randomUUID()}@example.test`,
      passwordHash: 'not-used-in-this-suite',
      name: 'Test Actor',
      roleId,
    })
    .returning();
  for (const branchId of branchIds) {
    await db.insert(userBranches).values({ userId: actor!.id, branchId }).onConflictDoNothing();
  }
  return actor!.id;
}

/** Drizzle wraps driver errors; the trigger message lives on the cause. */
async function expectAppendOnlyRejection(statement: string): Promise<void> {
  try {
    await db.execute(sql.raw(statement));
  } catch (error) {
    const cause = (error as Error).cause;
    expect(cause).toBeInstanceOf(Error);
    expect((cause as Error).message).toMatch(/append-only/i);
    return;
  }
  throw new Error(`Expected an append-only rejection for: ${statement}`);
}

/** Direct insert keeps the audit table free for assertions about posting only. */
async function insertAccount(
  branchId: string,
  code: string,
  name = code,
  type = 'asset',
) {
  const [account] = await db
    .insert(ledgerAccounts)
    .values({ branchId, code, name, type })
    .returning();
  return account!;
}

beforeEach(async () => {
  const test = await createTestDb();
  closeDb = test.close;
  invalidatePermissionCache();
  const [tenant] = await db.insert(society).values({ name: 'Test Society' }).returning();
  const [ka] = await db
    .insert(branches)
    .values({ societyId: tenant!.id, code: 'KA', name: 'Karnataka' })
    .returning();
  const [mh] = await db
    .insert(branches)
    .values({ societyId: tenant!.id, code: 'MH', name: 'Maharashtra' })
    .returning();
  karnataka = ka!.id;
  maharashtra = mh!.id;

  posterId = await createActor(await createRole('accountant', [VIEW, POST, REVERSE]), [karnataka]);
  viewerId = await createActor(await createRole('viewer', [VIEW]), [karnataka]);
  outsiderId = await createActor(await createRole('manager', [VIEW, POST, REVERSE]), [maharashtra]);

  // A verified config is part of the normal fixture: the dedicated gate suite
  // below clears it to prove that posting is refused without one. Inserted
  // directly so it does not pollute the audit-row counts of posting tests.
  await db.insert(ruleConfigs).values({
    branchId: karnataka,
    verifiedAt: new Date(),
    verifiedBy: posterId,
  });
});

afterEach(async () => {
  invalidatePermissionCache();
  await closeDb();
});

describe('chart of accounts', () => {
  it('creates accounts with an audit row and lists only in-scope branches', async () => {
    const cash = await createLedgerAccount(
      { code: 'CASH', name: 'Cash in hand', type: 'asset', branchId: karnataka },
      posterId,
    );
    await createLedgerAccount(
      { code: 'SHARE', name: 'Share capital', type: 'equity', branchId: maharashtra },
      outsiderId,
    );

    expect(cash).toMatchObject({
      code: 'CASH',
      name: 'Cash in hand',
      type: 'asset',
      branchId: karnataka,
      isActive: true,
    });
    const scoped = await listLedgerAccounts(posterId);
    expect(scoped.map((account) => account.code)).toEqual(['CASH']);
    const logs = await db.select().from(auditLogs);
    expect(logs).toHaveLength(2);
    expect(logs[0]).toMatchObject({
      actorId: posterId,
      branchId: karnataka,
      action: 'ledger_account.create',
      entityType: 'ledger_account',
      entityId: cash.id,
      before: null,
    });
  });

  it('refuses a duplicate code, an out-of-scope branch and a caller without ledger.post', async () => {
    await createLedgerAccount(
      { code: 'CASH', name: 'Cash', type: 'asset', branchId: karnataka },
      posterId,
    );
    await expect(
      createLedgerAccount(
        { code: 'CASH', name: 'Duplicate', type: 'asset', branchId: karnataka },
        posterId,
      ),
    ).rejects.toBeInstanceOf(DuplicateAccountCodeError);
    await expect(
      createLedgerAccount(
        { code: 'BANK', name: 'Bank', type: 'asset', branchId: maharashtra },
        posterId,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      createLedgerAccount(
        { code: 'BANK', name: 'Bank', type: 'asset', branchId: karnataka },
        viewerId,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(await db.select().from(ledgerAccounts)).toHaveLength(1);
    expect(await db.select().from(auditLogs)).toHaveLength(1);
  });

  it('enforces a unique account code per branch at the database level', async () => {
    await insertAccount(karnataka, 'CASH');
    const indexes = await db.execute(sql`
      SELECT indexname FROM pg_indexes
      WHERE schemaname = 'public'
        AND tablename = 'ledger_accounts'
        AND indexname = 'ledger_accounts_branch_code_unique'
    `);
    expect(indexes.rows).toHaveLength(1);
    await expect(insertAccount(karnataka, 'CASH')).rejects.toThrow();
    // The same code in another branch is a different account.
    await expect(insertAccount(maharashtra, 'CASH')).resolves.toBeDefined();
  });
});

describe('balanced posting', () => {
  it('dates voucher numbers by the IST calendar day, not the UTC day', () => {
    // 20:00 UTC is already 01:30 on the next day in IST (UTC+5:30).
    expect(voucherNoFor(new Date('2026-12-07T20:00:00.000Z'))).toMatch(/^V-20261208-/);
  });

  it('re-checks the ledger.post grant from transaction-local rows before writing', async () => {
    const cash = await insertAccount(karnataka, 'CASH');
    const capital = await insertAccount(karnataka, 'CAPITAL', 'Share capital', 'equity');
    vi.mocked(assertTxAccess).mockRejectedValueOnce(new ForbiddenError('revoked'));

    await expect(
      postEntries(
        {
          branchId: karnataka,
          memo: 'Revoked grant',
          actorId: posterId,
          entries: [
            { accountId: cash.id, direction: 'debit', paise: 100n },
            { accountId: capital.id, direction: 'credit', paise: 100n },
          ],
        },
        posterId,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(await db.select().from(vouchers)).toHaveLength(0);
  });

  it('posts equal debit and credit entries as exactly two entries in one audited voucher', async () => {
    const cash = await insertAccount(karnataka, 'CASH');
    const capital = await insertAccount(karnataka, 'CAPITAL', 'Share capital', 'equity');

    const { voucherId } = await postEntries(
      {
        branchId: karnataka,
        memo: 'Member share subscription',
        actorId: posterId,
        entries: [
          { accountId: cash.id, direction: 'debit', paise: 50000n },
          { accountId: capital.id, direction: 'credit', paise: 50000n },
        ],
      },
      posterId,
    );

    const [voucher] = await db.select().from(vouchers);
    const entries = await db.select().from(ledgerEntries);
    expect(voucher).toMatchObject({
      id: voucherId,
      branchId: karnataka,
      actorId: posterId,
      memo: 'Member share subscription',
      reversalOf: null,
    });
    expect(voucher!.voucherNo).toMatch(/^V-\d{8}-[0-9A-F]+$/);
    expect(entries).toHaveLength(2);
    expect(entries.map((entry) => entry.direction).sort()).toEqual(['credit', 'debit']);
    expect(entries.every((entry) => entry.voucherId === voucherId && entry.paise === 50000n)).toBe(
      true,
    );
    const logs = await db.select().from(auditLogs);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      actorId: posterId,
      branchId: karnataka,
      action: 'voucher.post',
      entityType: 'voucher',
      entityId: voucherId,
      before: null,
    });
    expect(logs[0]!.after).toMatchObject({ memo: 'Member share subscription', entryCount: 2 });
  });

  it('throws UnbalancedVoucherError and leaves no voucher, entry or audit row', async () => {
    const cash = await insertAccount(karnataka, 'CASH');
    const capital = await insertAccount(karnataka, 'CAPITAL', 'Share capital', 'equity');
    const input = {
      branchId: karnataka,
      memo: 'Bad voucher',
      actorId: posterId,
      entries: [
        { accountId: cash.id, direction: 'debit' as const, paise: 10000n },
        { accountId: capital.id, direction: 'credit' as const, paise: 9999n },
      ],
    };

    await expect(postEntries(input, posterId)).rejects.toBeInstanceOf(UnbalancedVoucherError);
    expect(await db.select().from(vouchers)).toEqual([]);
    expect(await db.select().from(ledgerEntries)).toEqual([]);
    expect(await db.select().from(auditLogs)).toEqual([]);
  });

  it('posts odd paise amounts exactly, without rounding', async () => {
    const cash = await insertAccount(karnataka, 'CASH');
    const income = await insertAccount(karnataka, 'INCOME', 'Income', 'income');
    await postEntries(
      {
        branchId: karnataka,
        memo: 'Odd paise',
        actorId: posterId,
        entries: [
          { accountId: cash.id, direction: 'debit', paise: 12345n },
          { accountId: income.id, direction: 'credit', paise: 12345n },
        ],
      },
      posterId,
    );
    await postEntries(
      {
        branchId: karnataka,
        memo: 'Several odd entries',
        actorId: posterId,
        entries: [
          { accountId: cash.id, direction: 'debit', paise: 10001n },
          { accountId: cash.id, direction: 'debit', paise: 1n },
          { accountId: income.id, direction: 'credit', paise: 10002n },
        ],
      },
      posterId,
    );

    const entries = await db.select().from(ledgerEntries);
    expect(entries.map((entry) => entry.paise).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))).toEqual([
      1n, 10001n, 10002n, 12345n, 12345n,
    ]);
    expect(await db.select().from(vouchers)).toHaveLength(2);
  });

  it('rejects unknown, inactive and out-of-branch accounts without writing anything', async () => {
    const cash = await insertAccount(karnataka, 'CASH');
    const otherBranch = await insertAccount(maharashtra, 'MH-CASH');
    await db
      .update(ledgerAccounts)
      .set({ isActive: false })
      .where(eq(ledgerAccounts.id, cash.id));
    const inactiveId = cash.id;
    const active = await insertAccount(karnataka, 'CAPITAL', 'Share capital', 'equity');

    for (const badId of [randomUUID(), otherBranch.id, inactiveId]) {
      await expect(
        postEntries(
          {
            branchId: karnataka,
            memo: 'Invalid account',
            actorId: posterId,
            entries: [
              { accountId: badId, direction: 'debit', paise: 100n },
              { accountId: active.id, direction: 'credit', paise: 100n },
            ],
          },
          posterId,
        ),
      ).rejects.toBeInstanceOf(UnknownAccountError);
    }
    expect(await db.select().from(vouchers)).toEqual([]);
    expect(await db.select().from(ledgerEntries)).toEqual([]);
    expect(await db.select().from(auditLogs)).toEqual([]);
  });

  it('refuses a caller without ledger.post and an out-of-scope branch', async () => {
    const cash = await insertAccount(karnataka, 'CASH');
    const capital = await insertAccount(karnataka, 'CAPITAL', 'Share capital', 'equity');
    const input = {
      branchId: karnataka,
      memo: 'Denied',
      actorId: posterId,
      entries: [
        { accountId: cash.id, direction: 'debit' as const, paise: 100n },
        { accountId: capital.id, direction: 'credit' as const, paise: 100n },
      ],
    };

    await expect(postEntries(input, viewerId)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      postEntries(
        {
          branchId: maharashtra,
          memo: 'Denied',
          actorId: posterId,
          entries: [
            { accountId: cash.id, direction: 'debit', paise: 100n },
            { accountId: capital.id, direction: 'credit', paise: 100n },
          ],
        },
        posterId,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(await db.select().from(vouchers)).toEqual([]);
    expect(await db.select().from(auditLogs)).toEqual([]);
  });

  it('refuses a duplicate voucher number with a friendly error and no rows', async () => {
    const cash = await insertAccount(karnataka, 'CASH');
    const capital = await insertAccount(karnataka, 'CAPITAL', 'Share capital', 'equity');
    const input = {
      branchId: karnataka,
      memo: 'Duplicate number',
      actorId: posterId,
      voucherNo: 'V-20260101-0001',
      entries: [
        { accountId: cash.id, direction: 'debit' as const, paise: 100n },
        { accountId: capital.id, direction: 'credit' as const, paise: 100n },
      ],
    };

    await expect(postEntries(input, posterId)).resolves.toMatchObject({
      voucherId: expect.any(String),
    });
    await expect(postEntries(input, posterId)).rejects.toBeInstanceOf(DuplicateVoucherNoError);
    expect(await db.select().from(vouchers)).toHaveLength(1);
    expect(await db.select().from(ledgerEntries)).toHaveLength(2);
  });
});

describe('go-live gate on balance changes', () => {
  const CONFIGURE = PERMISSIONS.RULES_CONFIGURE;
  const VERIFY = PERMISSIONS.RULES_VERIFY;

  function balancedInput(branchId: string, debitId: string, creditId: string) {
    return {
      branchId,
      memo: 'Gate test',
      actorId: randomUUID(),
      entries: [
        { accountId: debitId, direction: 'debit' as const, paise: 100n },
        { accountId: creditId, direction: 'credit' as const, paise: 100n },
      ],
    };
  }

  async function ruleActor(): Promise<string> {
    return createActor(await createRole('rule-admin', [CONFIGURE, VERIFY]), [karnataka]);
  }

  it('refuses to post on a fresh/unverified database and writes zero rows', async () => {
    await db.delete(ruleConfigs);
    const cash = await insertAccount(karnataka, 'CASH');
    const capital = await insertAccount(karnataka, 'CAPITAL', 'Share capital', 'equity');

    await expect(postEntries(balancedInput(karnataka, cash.id, capital.id), posterId)).rejects
      .toBeInstanceOf(RulesNotVerifiedError);
    expect(await db.select().from(vouchers)).toEqual([]);
    expect(await db.select().from(ledgerEntries)).toEqual([]);
    expect(await db.select().from(auditLogs)).toEqual([]);
  });

  it('verifying unlocks posting; a later save relocks it', async () => {
    await db.delete(ruleConfigs);
    const actorId = await ruleActor();
    const cash = await insertAccount(karnataka, 'CASH');
    const capital = await insertAccount(karnataka, 'CAPITAL', 'Share capital', 'equity');
    await saveRules({ branchId: karnataka, savingsRateBps: 600 }, actorId);

    await expect(postEntries(balancedInput(karnataka, cash.id, capital.id), posterId)).rejects
      .toBeInstanceOf(RulesNotVerifiedError);
    await verifyRules(actorId, karnataka);
    await expect(
      postEntries(balancedInput(karnataka, cash.id, capital.id), posterId),
    ).resolves.toMatchObject({ voucherId: expect.any(String) });
    expect(await db.select().from(vouchers)).toHaveLength(1);

    await saveRules({ branchId: karnataka, savingsRateBps: 700 }, actorId);
    await expect(postEntries(balancedInput(karnataka, cash.id, capital.id), posterId)).rejects
      .toBeInstanceOf(RulesNotVerifiedError);
    expect(await db.select().from(vouchers)).toHaveLength(1);
    expect(await db.select().from(ledgerEntries)).toHaveLength(2);
  });

  it('does not let another branch\'s verified rules unlock this branch', async () => {
    await db.delete(ruleConfigs);
    await db.insert(ruleConfigs).values({
      branchId: maharashtra,
      verifiedAt: new Date(),
      verifiedBy: posterId,
    });
    const kaCash = await insertAccount(karnataka, 'CASH');
    const kaCapital = await insertAccount(karnataka, 'CAPITAL', 'Share capital', 'equity');
    const mhCash = await insertAccount(maharashtra, 'MH-CASH');
    const mhCapital = await insertAccount(maharashtra, 'MH-CAPITAL', 'Share capital', 'equity');

    await expect(postEntries(balancedInput(karnataka, kaCash.id, kaCapital.id), posterId))
      .rejects.toBeInstanceOf(RulesNotVerifiedError);
    expect(await db.select().from(vouchers)).toEqual([]);
    await expect(
      postEntries(balancedInput(maharashtra, mhCash.id, mhCapital.id), outsiderId),
    ).resolves.toMatchObject({ voucherId: expect.any(String) });
  });

  it('blocks reversals once a previously verified config is saved again', async () => {
    const cash = await insertAccount(karnataka, 'CASH');
    const capital = await insertAccount(karnataka, 'CAPITAL', 'Share capital', 'equity');
    const { voucherId } = await postEntries(balancedInput(karnataka, cash.id, capital.id), posterId);
    await db.update(ruleConfigs).set({ verifiedAt: null });

    await expect(reverseVoucher(voucherId, 'Now blocked', posterId)).rejects.toBeInstanceOf(
      RulesNotVerifiedError,
    );
    expect(await db.select().from(vouchers)).toHaveLength(1);
    expect(await db.select().from(ledgerEntries)).toHaveLength(2);
  });
});

describe('reversals', () => {
  async function postedVoucher(paise = 7500n) {
    const cash = await insertAccount(karnataka, 'CASH');
    const capital = await insertAccount(karnataka, 'CAPITAL', 'Share capital', 'equity');
    const { voucherId } = await postEntries(
      {
        branchId: karnataka,
        memo: 'Original posting',
        actorId: posterId,
        entries: [
          { accountId: cash.id, direction: 'debit', paise },
          { accountId: capital.id, direction: 'credit', paise },
        ],
      },
      posterId,
    );
    const [voucher] = await db.select().from(vouchers).where(eq(vouchers.id, voucherId));
    return { voucher: voucher!, voucherId };
  }

  it('re-checks the ledger.reverse grant from transaction-local rows before writing', async () => {
    const { voucherId } = await postedVoucher();
    vi.mocked(assertTxAccess).mockRejectedValueOnce(new ForbiddenError('revoked'));

    await expect(reverseVoucher(voucherId, 'Revoked grant', posterId)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect(await db.select().from(vouchers)).toHaveLength(1);
  });

  it('creates flipped entries and never mutates the original voucher or entries', async () => {
    const { voucher, voucherId } = await postedVoucher(7500n);
    const originalEntries = await db.select().from(ledgerEntries);
    const originalAudit = await db.select().from(auditLogs);

    const reversal = await reverseVoucher(voucherId, 'Entry made in error', posterId);

    const allVouchers = await db.select().from(vouchers);
    const reversalRow = allVouchers.find((row) => row.id === reversal.voucherId)!;
    expect(reversalRow).toMatchObject({
      branchId: karnataka,
      actorId: posterId,
      reversalOf: voucherId,
    });
    expect(reversalRow.memo).toContain('Entry made in error');
    const [unchanged] = await db.select().from(vouchers).where(eq(vouchers.id, voucherId));
    expect(unchanged).toEqual(voucher);
    const allEntries = await db.select().from(ledgerEntries);
    expect(allEntries).toHaveLength(4);
    // Row order is not guaranteed; group by voucher, then by account.
    const original = allEntries.filter((entry) => entry.voucherId === voucherId);
    const flipped = allEntries.filter((entry) => entry.voucherId === reversal.voucherId);
    expect(original.map((entry) => entry.id).sort()).toEqual(
      originalEntries.map((entry) => entry.id).sort(),
    );
    expect(flipped).toHaveLength(2);
    for (const entry of flipped) {
      const source = originalEntries.find((candidate) => candidate.accountId === entry.accountId)!;
      expect(entry.direction).toBe(source.direction === 'debit' ? 'credit' : 'debit');
      expect(entry.paise).toBe(source.paise);
    }
    const logs = await db.select().from(auditLogs);
    expect(logs).toHaveLength(2);
    expect(logs[0]).toEqual(originalAudit[0]);
    expect(logs[1]).toMatchObject({
      action: 'voucher.reverse',
      entityType: 'voucher',
      entityId: reversal.voucherId,
      before: { originalVoucherId: voucherId, reason: 'Entry made in error' },
    });
  });

  it('refuses a second reversal, an unknown voucher and an unauthorized actor', async () => {
    const { voucherId } = await postedVoucher();
    await reverseVoucher(voucherId, 'First correction', posterId);

    await expect(reverseVoucher(voucherId, 'Second correction', posterId)).rejects.toBeInstanceOf(
      VoucherAlreadyReversedError,
    );
    await expect(reverseVoucher(randomUUID(), 'Unknown', posterId)).rejects.toBeInstanceOf(
      VoucherNotFoundError,
    );
    await expect(reverseVoucher(voucherId, 'No grant', viewerId)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    // The database closes the race even if a caller bypasses the service check.
    await expect(
      db.insert(vouchers).values({
        branchId: karnataka,
        voucherNo: 'V-20260101-9999',
        actorId: posterId,
        reversalOf: voucherId,
      }),
    ).rejects.toThrow();
    expect(await db.select().from(vouchers)).toHaveLength(2);
    expect(await db.select().from(ledgerEntries)).toHaveLength(4);
    expect(await db.select().from(auditLogs)).toHaveLength(2);
  });

  it('allows a reversal by another in-scope branch actor with the reverse grant', async () => {
    const { voucherId } = await postedVoucher();
    const otherPosterId = await createActor(
      await createRole('senior-accountant', [VIEW, POST, REVERSE]),
      [karnataka],
    );
    await expect(reverseVoucher(voucherId, 'Corrected by colleague', otherPosterId)).resolves.toEqual({
      voucherId: expect.any(String),
    });
  });
});

describe('transaction-scoped posting seams', () => {
  async function postingSetup() {
    const cash = await insertAccount(karnataka, 'CASH');
    const capital = await insertAccount(karnataka, 'CAPITAL', 'Share capital', 'equity');
    const inputFor = (memo: string) => ({
      branchId: karnataka,
      memo,
      actorId: posterId,
      entries: [
        { accountId: cash.id, direction: 'debit' as const, paise: 5000n },
        { accountId: capital.id, direction: 'credit' as const, paise: 5000n },
      ],
    });
    return { inputFor };
  }

  it('commits two seam postings inside one caller-owned transaction', async () => {
    const { inputFor } = await postingSetup();

    const results = await db.transaction(async (tx) => [
      await postEntriesInTx(tx, inputFor('First seam posting')),
      await postEntriesInTx(tx, inputFor('Second seam posting')),
    ]);

    const ids = results.map((result) => result.voucherId);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    expect((await db.select().from(vouchers)).map((voucher) => voucher.id).sort()).toEqual(
      [...ids].sort(),
    );
    expect(await db.select().from(ledgerEntries)).toHaveLength(4);
    const logs = await db.select().from(auditLogs);
    expect(logs).toHaveLength(2);
    expect(logs.every((log) => log.action === 'voucher.post')).toBe(true);
  });

  it('rolls back both seam postings and their audit rows on outer failure', async () => {
    const { inputFor } = await postingSetup();

    await expect(
      db.transaction(async (tx) => {
        await postEntriesInTx(tx, inputFor('Rolled back one'));
        await postEntriesInTx(tx, inputFor('Rolled back two'));
        throw new Error('outer failure');
      }),
    ).rejects.toThrow('outer failure');

    expect(await db.select().from(vouchers)).toEqual([]);
    expect(await db.select().from(ledgerEntries)).toEqual([]);
    expect(await db.select().from(auditLogs)).toEqual([]);
  });

  it('rejects unbalanced seam input without writing any row', async () => {
    const { inputFor } = await postingSetup();
    const input = inputFor('Unbalanced seam posting');
    input.entries[1]!.paise = 4999n;

    await expect(
      db.transaction(async (tx) => postEntriesInTx(tx, input)),
    ).rejects.toBeInstanceOf(UnbalancedVoucherError);
    expect(await db.select().from(vouchers)).toEqual([]);
    expect(await db.select().from(ledgerEntries)).toEqual([]);
    expect(await db.select().from(auditLogs)).toEqual([]);
  });

  it('rolls back a seam reversal when the caller transaction fails', async () => {
    const { inputFor } = await postingSetup();
    const { voucherId } = await postEntries(inputFor('Originally posted'), posterId);

    await expect(
      db.transaction(async (tx) => {
        await reverseVoucherInTx(tx, voucherId, 'Seen in error', posterId);
        throw new Error('outer failure after reversal');
      }),
    ).rejects.toThrow('outer failure after reversal');

    expect(await db.select().from(vouchers)).toHaveLength(1);
    expect(await db.select().from(ledgerEntries)).toHaveLength(2);
    const logs = await db.select().from(auditLogs);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ action: 'voucher.post', entityId: voucherId });
  });
});

describe('appendAudit with a real transaction', () => {
  const input = {
    actorId: '',
    branchId: '',
    action: 'voucher.post',
    entityType: 'voucher',
    entityId: 'tx-1',
    before: null,
    after: { note: 'transaction test' },
  };

  beforeEach(() => {
    input.actorId = posterId;
    input.branchId = karnataka;
  });

  it('writes the audit row when the transaction commits', async () => {
    await db.transaction(async (tx) => {
      await appendAudit(input, tx);
    });
    const rows = await db.select().from(auditLogs);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: 'voucher.post', entityId: 'tx-1' });
  });

  it('rolls the audit row back when the transaction throws', async () => {
    await expect(
      db.transaction(async (tx) => {
        await appendAudit(input, tx);
        throw new Error('rollback the posting');
      }),
    ).rejects.toThrow('rollback the posting');
    expect(await db.select().from(auditLogs)).toEqual([]);
  });
});

describe('ledger storage constraints', () => {
  it('declares the unique indexes in both SQL and the Drizzle schema', async () => {
    const ddl = await db.execute(sql`
      SELECT indexname FROM pg_indexes
      WHERE schemaname = 'public'
        AND tablename IN ('vouchers', 'ledger_accounts')
        AND indexname IN ('vouchers_voucher_no_unique', 'ledger_accounts_branch_code_unique')
      ORDER BY indexname
    `);
    expect(ddl.rows.map((row: { indexname: string }) => row.indexname)).toEqual([
      'ledger_accounts_branch_code_unique',
      'vouchers_voucher_no_unique',
    ]);

    const voucherIndexes = getTableConfig(vouchers).indexes;
    expect(
      voucherIndexes.some(
        (index) => index.config.name === 'vouchers_voucher_no_unique' && index.config.unique,
      ),
    ).toBe(true);
    const accountIndexes = getTableConfig(ledgerAccounts).indexes;
    expect(
      accountIndexes.some(
        (index) => index.config.name === 'ledger_accounts_branch_code_unique' && index.config.unique,
      ),
    ).toBe(true);
  });

  it('refuses a database-level unique voucher number and mutation of posted history', async () => {
    const cash = await insertAccount(karnataka, 'CASH');
    const capital = await insertAccount(karnataka, 'CAPITAL', 'Share capital', 'equity');
    await postEntries(
      {
        branchId: karnataka,
        memo: 'History',
        actorId: posterId,
        voucherNo: 'V-20260101-0002',
        entries: [
          { accountId: cash.id, direction: 'debit', paise: 1n },
          { accountId: capital.id, direction: 'credit', paise: 1n },
        ],
      },
      posterId,
    );

    await expect(
      db.insert(vouchers).values({
        branchId: karnataka,
        voucherNo: 'V-20260101-0002',
        actorId: posterId,
      }),
    ).rejects.toThrow();

    await expectAppendOnlyRejection("UPDATE vouchers SET memo = 'tampered'");
    await expectAppendOnlyRejection('DELETE FROM ledger_entries');
    expect(await db.select().from(vouchers)).toHaveLength(1);
    expect(await db.select().from(ledgerEntries)).toHaveLength(2);
  });
});
