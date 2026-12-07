import { randomUUID } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  auditLogs,
  branches,
  db,
  ledgerAccounts,
  ledgerEntries,
  members,
  permissions,
  rolePermissions,
  roles,
  ruleConfigs,
  savingAccounts,
  savingSchemes,
  savingTransactions,
  society,
  userBranches,
  users,
  vouchers,
  type Db,
} from '../../src/db';
import { formatAccountNo, formatMemberNo } from '../../src/lib/ids';
import { postEntriesInTx, reverseVoucherInTx } from '../../src/lib/ledger/service';
import { ForbiddenError, invalidatePermissionCache } from '../../src/lib/rbac/guards';
import { PERMISSIONS } from '../../src/lib/rbac/permissions';
import { RulesNotVerifiedError } from '../../src/lib/rules/gate';
import { assertTxAccess } from '../../src/lib/rbac/tx-access';
import {
  AccountClosedError,
  assertSavingsBalancesReconciled,
  createScheme,
  deposit,
  DuplicateSchemeCodeError,
  getAccount,
  InsufficientBalanceError,
  listAccounts,
  listEligibleMembers,
  listSchemes,
  listTransactionReversals,
  listTransactions,
  openAccount,
  ReversalOfReversalError,
  reverseSavingTransaction,
  schemeSchema,
  TransactionAlreadyReversedError,
  withdraw,
} from '../../src/lib/savings/service';
import { createTestDb } from '../helpers/db';

/** Deterministically force one sequence collision to exercise the retry path. */
vi.mock('../../src/lib/ids', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/lib/ids')>();
  return {
    ...actual,
    formatMemberNo: vi.fn(actual.formatMemberNo),
    formatAccountNo: vi.fn(actual.formatAccountNo),
  };
});

/** Spy on the posting seams so tests can intercept or observe them. */
vi.mock('../../src/lib/ledger/service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/lib/ledger/service')>();
  return {
    ...actual,
    postEntriesInTx: vi.fn(actual.postEntriesInTx),
    reverseVoucherInTx: vi.fn(actual.reverseVoucherInTx),
  };
});

/**
 * Spy on the transaction-local authorization seam so a test can revoke a
 * grant or branch assignment through `tx` after the pre-tx cache refresh but
 * before the in-transaction check. The real guard is the default behaviour.
 */
vi.mock('../../src/lib/rbac/tx-access', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/lib/rbac/tx-access')>();
  return { ...actual, assertTxAccess: vi.fn(actual.assertTxAccess) };
});

/** Fail the final savings audit write to prove the whole outer transaction rolls back. */
const { auditFailure } = vi.hoisted(() => ({ auditFailure: { enabled: false } }));
vi.mock('../../src/lib/audit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/lib/audit')>();
  return {
    ...actual,
    appendAudit: vi.fn(async (...args: Parameters<typeof actual.appendAudit>) => {
      if (auditFailure.enabled && args[0].action === 'saving_transaction.reversal') {
        throw new Error('simulated audit failure');
      }
      return actual.appendAudit(...args);
    }),
  };
});

let closeDb: () => Promise<void>;
let societyId: string;
let karnataka: string;
let maharashtra: string;

const VIEW = PERMISSIONS.SAVINGS_VIEW;
const OPEN = PERMISSIONS.SAVINGS_OPEN;
const TRANSACT = PERMISSIONS.SAVINGS_TRANSACT;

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

/** Direct insert keeps the audit table free for assertions about createScheme. */
async function insertScheme(
  branchId: string,
  code: string,
  rateBps = 500,
  name = `Scheme ${code}`,
) {
  const [scheme] = await db
    .insert(savingSchemes)
    .values({ societyId, branchId, code, name, rateBps })
    .returning();
  return scheme!;
}

/** Direct insert keeps the audit table free for assertions about openAccount. */
async function insertMember(branchId: string, memberNo: string) {
  const [member] = await db
    .insert(members)
    .values({
      branchId,
      memberNo,
      name: `Member ${memberNo}`,
      enrollDate: '2026-01-01',
      mobile: '9876543210',
    })
    .returning();
  return member!;
}

/** Direct inserts keep audit counts free for assertions about money movement. */
async function verifyRules(branchId: string): Promise<void> {
  await db.insert(ruleConfigs).values({ branchId, verifiedAt: new Date() });
}

async function insertPostingAccounts(branchId: string): Promise<void> {
  await db.insert(ledgerAccounts).values([
    { branchId, code: 'CASH', name: 'Cash', type: 'asset' },
    { branchId, code: 'SAVINGS_LIABILITY', name: 'Member savings liability', type: 'liability' },
  ]);
}

async function insertAccount(branchId: string, accountNo: string) {
  const member = await insertMember(branchId, accountNo);
  const scheme = await insertScheme(branchId, `${accountNo.slice(0, 2)}_REG`);
  const [account] = await db
    .insert(savingAccounts)
    .values({
      branchId,
      memberId: member.id,
      schemeId: scheme.id,
      accountNo,
      status: 'active',
      balancePaise: 0n,
      openedOn: '2026-01-01',
    })
    .returning();
  return account!;
}

async function createTransactor(branchIds: string[] = [karnataka]): Promise<string> {
  return createActor(await createRole(`transactor-${randomUUID()}`, [VIEW, TRANSACT]), branchIds);
}

const REVERSE = PERMISSIONS.SAVINGS_REVERSE;

async function createReverser(branchIds: string[] = [karnataka]): Promise<string> {
  return createActor(await createRole(`reverser-${randomUUID()}`, [VIEW, TRANSACT, REVERSE]), branchIds);
}

async function moneyRowCounts() {
  return {
    transactions: (await db.select().from(savingTransactions)).length,
    vouchers: (await db.select().from(vouchers)).length,
    entries: (await db.select().from(ledgerEntries)).length,
    audit: (await db.select().from(auditLogs)).length,
  };
}

/**
 * Hook the in-transaction authorization seam: revoke through the supplied
 * transaction (so the fresh reads see the change), then delegate to the real
 * guard. The revocation is rolled back with the refused posting.
 */
async function hookRevoke(revoke: (tx: Db) => Promise<void>): Promise<void> {
  const seam = vi.mocked(assertTxAccess);
  const real = seam.getMockImplementation();
  if (!real) {
    throw new Error('tx-access seam has no default implementation');
  }
  seam.mockImplementationOnce(async (tx, actorId, permission, branchId) => {
    await revoke(tx);
    return real(tx, actorId, permission, branchId);
  });
}

/** Resolve ids outside the transaction; the delete itself runs through tx. */
async function revokeGrantHook(actorId: string, key: string): Promise<(tx: Db) => Promise<void>> {
  const [actor] = await db
    .select({ roleId: users.roleId })
    .from(users)
    .where(eq(users.id, actorId))
    .limit(1);
  const [grant] = await db
    .select({ id: permissions.id })
    .from(permissions)
    .where(eq(permissions.key, key))
    .limit(1);
  return async (tx) => {
    await tx
      .delete(rolePermissions)
      .where(
        and(
          eq(rolePermissions.roleId, actor!.roleId),
          eq(rolePermissions.permissionId, grant!.id),
        ),
      );
  };
}

/** Remove one branch assignment through tx, after the pre-tx cache refresh. */
function revokeBranchHook(actorId: string, branchId: string): (tx: Db) => Promise<void> {
  return async (tx) => {
    await tx
      .delete(userBranches)
      .where(and(eq(userBranches.userId, actorId), eq(userBranches.branchId, branchId)));
  };
}

beforeEach(async () => {
  const test = await createTestDb();
  closeDb = test.close;
  invalidatePermissionCache();
  auditFailure.enabled = false;
  vi.mocked(postEntriesInTx).mockClear();
  vi.mocked(reverseVoucherInTx).mockClear();
  vi.mocked(assertTxAccess).mockClear();
  const [tenant] = await db.insert(society).values({ name: 'Test Society' }).returning();
  societyId = tenant!.id;
  const [ka] = await db
    .insert(branches)
    .values({ societyId, code: 'KA', name: 'Karnataka' })
    .returning();
  const [mh] = await db
    .insert(branches)
    .values({ societyId, code: 'MH', name: 'Maharashtra' })
    .returning();
  karnataka = ka!.id;
  maharashtra = mh!.id;
});

afterEach(async () => {
  invalidatePermissionCache();
  await closeDb();
});

describe('schemeSchema', () => {
  it('accepts an integer rate in basis points from 0 to 10000 and rejects anything else', () => {
    const valid = { branchId: karnataka, code: 'REG', name: 'Regular', rateBps: 750 };
    expect(schemeSchema.safeParse(valid).success).toBe(true);
    expect(schemeSchema.safeParse({ ...valid, rateBps: 0 }).success).toBe(true);
    expect(schemeSchema.safeParse({ ...valid, rateBps: 10000 }).success).toBe(true);
    expect(schemeSchema.safeParse({ ...valid, rateBps: -1 }).success).toBe(false);
    expect(schemeSchema.safeParse({ ...valid, rateBps: 10001 }).success).toBe(false);
    expect(schemeSchema.safeParse({ ...valid, rateBps: 1.5 }).success).toBe(false);
  });

  it('requires a branch, code and name', () => {
    expect(schemeSchema.safeParse({ code: 'REG', name: 'Regular', rateBps: 500 }).success).toBe(
      false,
    );
    expect(schemeSchema.safeParse({ branchId: karnataka, name: 'Regular', rateBps: 500 }).success).toBe(
      false,
    );
    expect(schemeSchema.safeParse({ branchId: karnataka, code: 'REG', rateBps: 500 }).success).toBe(
      false,
    );
  });
});

describe('createScheme', () => {
  it('denies a non-admin viewer and writes nothing', async () => {
    const viewerRole = await createRole('viewer', [VIEW]);
    const viewerId = await createActor(viewerRole, [karnataka]);

    await expect(
      createScheme(
        { branchId: karnataka, code: 'REG', name: 'Regular', rateBps: 500 },
        viewerId,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(await db.select().from(savingSchemes)).toHaveLength(0);
    expect(await db.select().from(auditLogs)).toHaveLength(0);
  });

  it('denies an actor with savings.open on a branch it is not assigned to', async () => {
    const managerRole = await createRole('manager', [VIEW, OPEN]);
    const managerId = await createActor(managerRole, [karnataka]);

    await expect(
      createScheme({ branchId: maharashtra, code: 'REG', name: 'Regular', rateBps: 500 }, managerId),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(await db.select().from(savingSchemes)).toHaveLength(0);
    expect(await db.select().from(auditLogs)).toHaveLength(0);
  });

  it('rejects a duplicate code in the same branch and leaves the first row intact', async () => {
    const adminRole = await createRole('admin', [VIEW, OPEN]);
    const adminId = await createActor(adminRole, [karnataka, maharashtra]);

    const created = await createScheme(
      { branchId: karnataka, code: 'REG', name: 'Regular', rateBps: 500 },
      adminId,
    );
    expect(created.code).toBe('REG');
    await expect(
      createScheme(
        { branchId: karnataka, code: 'REG', name: 'Duplicate', rateBps: 600 },
        adminId,
      ),
    ).rejects.toBeInstanceOf(DuplicateSchemeCodeError);
    expect(await db.select().from(savingSchemes)).toHaveLength(1);
    expect(await db.select().from(auditLogs)).toHaveLength(1);
  });

  it('allows the same code in another branch', async () => {
    const adminRole = await createRole('admin', [VIEW, OPEN]);
    const adminId = await createActor(adminRole, [karnataka, maharashtra]);

    await createScheme(
      { branchId: karnataka, code: 'REG', name: 'Regular KA', rateBps: 500 },
      adminId,
    );
    const second = await createScheme(
      { branchId: maharashtra, code: 'REG', name: 'Regular MH', rateBps: 600 },
      adminId,
    );
    expect(second.branchId).toBe(maharashtra);
    expect(await db.select().from(savingSchemes)).toHaveLength(2);
  });

  it('appends one audit row for the actor and the new scheme', async () => {
    const adminRole = await createRole('admin', [VIEW, OPEN]);
    const adminId = await createActor(adminRole, [karnataka]);

    const scheme = await createScheme(
      { branchId: karnataka, code: 'REG', name: 'Regular', rateBps: 750 },
      adminId,
    );
    const logs = await db.select().from(auditLogs);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      actorId: adminId,
      branchId: scheme.branchId,
      action: 'saving_scheme.create',
      entityType: 'saving_scheme',
      entityId: scheme.id,
    });
    expect(logs[0]!.after).toMatchObject({
      branchId: karnataka,
      code: 'REG',
      name: 'Regular',
      rateBps: 750,
    });
  });
});

describe('listSchemes', () => {
  it('shows only the assigned branch to a scoped actor, and all branches to an admin', async () => {
    const managerRole = await createRole('manager', [VIEW, OPEN]);
    const managerId = await createActor(managerRole, [karnataka]);
    const adminRole = await createRole('admin', [VIEW, OPEN]);
    const adminId = await createActor(adminRole);

    await insertScheme(karnataka, 'KA_REG');
    await insertScheme(maharashtra, 'MH_REG');

    expect((await listSchemes(managerId)).map((row) => row.code)).toEqual(['KA_REG']);
    expect((await listSchemes(adminId)).map((row) => row.code)).toEqual(['KA_REG', 'MH_REG']);
  });

  it('returns nothing for a scoped actor with no branch assignments', async () => {
    const viewerRole = await createRole('viewer', [VIEW]);
    const viewerId = await createActor(viewerRole);
    await insertScheme(karnataka, 'KA_REG');

    expect(await listSchemes(viewerId)).toEqual([]);
  });

  it('denies an actor without savings.view', async () => {
    const guestRole = await createRole('guest', [OPEN]);
    const guestId = await createActor(guestRole, [karnataka]);

    await expect(listSchemes(guestId)).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe('openAccount', () => {
  it('denies an actor without savings.open and writes nothing', async () => {
    const viewerRole = await createRole('viewer', [VIEW]);
    const viewerId = await createActor(viewerRole, [karnataka]);
    const member = await insertMember(karnataka, 'KA-000001');
    const scheme = await insertScheme(karnataka, 'KA_REG');

    await expect(
      openAccount({ branchId: karnataka, memberId: member.id, schemeId: scheme.id }, viewerId),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(await db.select().from(savingAccounts)).toHaveLength(0);
    expect(await db.select().from(auditLogs)).toHaveLength(0);
  });

  it('rejects an unknown member or scheme without writing anything', async () => {
    const adminRole = await createRole('admin', [VIEW, OPEN]);
    const adminId = await createActor(adminRole, [karnataka]);
    const member = await insertMember(karnataka, 'KA-000001');
    const scheme = await insertScheme(karnataka, 'KA_REG');

    await expect(
      openAccount(
        { branchId: karnataka, memberId: randomUUID(), schemeId: scheme.id },
        adminId,
      ),
    ).rejects.toThrow(/member not found/i);
    await expect(
      openAccount(
        { branchId: karnataka, memberId: member.id, schemeId: randomUUID() },
        adminId,
      ),
    ).rejects.toThrow(/scheme not found/i);
    expect(await db.select().from(savingAccounts)).toHaveLength(0);
    expect(await db.select().from(auditLogs)).toHaveLength(0);
  });

  it('rejects a member in another branch, even for an admin, without writes', async () => {
    const adminRole = await createRole('admin', [VIEW, OPEN]);
    const adminId = await createActor(adminRole, [karnataka, maharashtra]);
    const member = await insertMember(maharashtra, 'MH-000001');
    const scheme = await insertScheme(karnataka, 'KA_REG');

    await expect(
      openAccount({ branchId: karnataka, memberId: member.id, schemeId: scheme.id }, adminId),
    ).rejects.toThrow(/member.*branch/i);
    expect(await db.select().from(savingAccounts)).toHaveLength(0);
    expect(await db.select().from(auditLogs)).toHaveLength(0);
  });

  it('denies a member outside the actor scope and a scheme in another branch', async () => {
    const managerRole = await createRole('manager', [VIEW, OPEN]);
    const managerId = await createActor(managerRole, [karnataka]);
    const outsideMember = await insertMember(maharashtra, 'MH-000001');
    const localMember = await insertMember(karnataka, 'KA-000001');
    const localScheme = await insertScheme(karnataka, 'KA_REG');
    const outsideScheme = await insertScheme(maharashtra, 'MH_REG');

    await expect(
      openAccount(
        { branchId: karnataka, memberId: outsideMember.id, schemeId: localScheme.id },
        managerId,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      openAccount(
        { branchId: karnataka, memberId: localMember.id, schemeId: outsideScheme.id },
        managerId,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(await db.select().from(savingAccounts)).toHaveLength(0);
    expect(await db.select().from(auditLogs)).toHaveLength(0);
  });

  it('generates an independent branch-prefixed sequence with a zero opening balance', async () => {
    const adminRole = await createRole('admin', [VIEW, OPEN]);
    const adminId = await createActor(adminRole, [karnataka, maharashtra]);
    const kaMember1 = await insertMember(karnataka, 'KA-000001');
    const kaMember2 = await insertMember(karnataka, 'KA-000002');
    const mhMember = await insertMember(maharashtra, 'MH-000001');
    const kaScheme = await insertScheme(karnataka, 'KA_REG');
    const mhScheme = await insertScheme(maharashtra, 'MH_REG');

    const first = await openAccount(
      { branchId: karnataka, memberId: kaMember1.id, schemeId: kaScheme.id },
      adminId,
    );
    const second = await openAccount(
      { branchId: karnataka, memberId: kaMember2.id, schemeId: kaScheme.id },
      adminId,
    );
    const third = await openAccount(
      { branchId: maharashtra, memberId: mhMember.id, schemeId: mhScheme.id },
      adminId,
    );

    expect([first.accountNo, second.accountNo, third.accountNo]).toEqual([
      'KA-SB-000001',
      'KA-SB-000002',
      'MH-SB-000001',
    ]);
    for (const account of [first, second, third]) {
      expect(account.balancePaise).toBe(0n);
      expect(account.status).toBe('active');
      expect(account.openedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it('appends exactly one audit row for the new account', async () => {
    const adminRole = await createRole('admin', [VIEW, OPEN]);
    const adminId = await createActor(adminRole, [karnataka]);
    const member = await insertMember(karnataka, 'KA-000001');
    const scheme = await insertScheme(karnataka, 'KA_REG');

    const account = await openAccount(
      { branchId: karnataka, memberId: member.id, schemeId: scheme.id },
      adminId,
    );
    const logs = await db.select().from(auditLogs);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      actorId: adminId,
      branchId: karnataka,
      action: 'saving_account.open',
      entityType: 'saving_account',
      entityId: account.id,
    });
    expect(logs[0]!.after).toMatchObject({
      accountNo: account.accountNo,
      branchId: karnataka,
      memberId: member.id,
      schemeId: scheme.id,
      balancePaise: '0',
    });
  });
});

describe('listAccounts', () => {
  it('hides other branches from a scoped actor and filters by member', async () => {
    const managerRole = await createRole('manager', [VIEW, OPEN]);
    const managerId = await createActor(managerRole, [karnataka]);
    const adminRole = await createRole('admin', [VIEW, OPEN]);
    const adminId = await createActor(adminRole);
    const kaMember = await insertMember(karnataka, 'KA-000001');
    const mhMember = await insertMember(maharashtra, 'MH-000001');
    const kaScheme = await insertScheme(karnataka, 'KA_REG');
    const mhScheme = await insertScheme(maharashtra, 'MH_REG');

    await openAccount(
      { branchId: karnataka, memberId: kaMember.id, schemeId: kaScheme.id },
      adminId,
    );
    await openAccount(
      { branchId: maharashtra, memberId: mhMember.id, schemeId: mhScheme.id },
      adminId,
    );

    const scoped = await listAccounts({ page: 1 }, managerId);
    expect(scoped.rows.map((row) => row.branchId)).toEqual([karnataka]);
    expect(scoped.total).toBe(1);
    expect((await listAccounts({ page: 1 }, adminId)).total).toBe(2);
    expect((await listAccounts({ memberId: mhMember.id, page: 1 }, adminId)).rows).toHaveLength(1);
    expect((await listAccounts({ memberId: kaMember.id, page: 1 }, managerId)).total).toBe(1);
  });

  it('returns an empty page to a scoped actor with no branches, and denies without savings.view', async () => {
    const viewerRole = await createRole('viewer', [VIEW]);
    const viewerId = await createActor(viewerRole);
    const guestRole = await createRole('guest', [OPEN]);
    const guestId = await createActor(guestRole, [karnataka]);

    expect(await listAccounts({ page: 1 }, viewerId)).toEqual({ rows: [], total: 0 });
    await expect(listAccounts({ page: 1 }, guestId)).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe('getAccount', () => {
  it('reads an account in scope, denies one outside scope, and rejects an unknown id', async () => {
    const managerRole = await createRole('manager', [VIEW, OPEN]);
    const managerId = await createActor(managerRole, [karnataka]);
    const adminRole = await createRole('admin', [VIEW, OPEN]);
    const adminId = await createActor(adminRole);
    const kaMember = await insertMember(karnataka, 'KA-000001');
    const mhMember = await insertMember(maharashtra, 'MH-000001');
    const kaScheme = await insertScheme(karnataka, 'KA_REG');
    const mhScheme = await insertScheme(maharashtra, 'MH_REG');

    const kaAccount = await openAccount(
      { branchId: karnataka, memberId: kaMember.id, schemeId: kaScheme.id },
      adminId,
    );
    const mhAccount = await openAccount(
      { branchId: maharashtra, memberId: mhMember.id, schemeId: mhScheme.id },
      adminId,
    );

    expect((await getAccount(kaAccount.id, managerId)).accountNo).toBe('KA-SB-000001');
    await expect(getAccount(mhAccount.id, managerId)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(getAccount(randomUUID(), adminId)).rejects.toThrow(/account not found/i);
  });
});

describe('openAccount sequence collision', () => {
  it('retries in a fresh transaction and opens with the next free number', async () => {
    const adminRole = await createRole('admin', [VIEW, OPEN]);
    const adminId = await createActor(adminRole, [karnataka, maharashtra]);
    const member = await insertMember(karnataka, 'KA-000001');
    const otherMember = await insertMember(karnataka, 'KA-000002');
    const scheme = await insertScheme(karnataka, 'KA_REG');
    // Another opener took KA-SB-000001 after this call's first allocation.
    await db.insert(savingAccounts).values({
      branchId: karnataka,
      memberId: otherMember.id,
      schemeId: scheme.id,
      accountNo: 'KA-SB-000001',
      status: 'active',
      balancePaise: 0n,
      openedOn: '2026-01-01',
    });

    const formatSpy = vi.mocked(formatAccountNo);
    formatSpy.mockClear();
    formatSpy.mockImplementationOnce(() => 'KA-SB-000001');
    const opened = await openAccount(
      { branchId: karnataka, memberId: member.id, schemeId: scheme.id },
      adminId,
    );

    expect(opened.accountNo).toBe('KA-SB-000002');
    expect(formatSpy).toHaveBeenCalledTimes(2);
    expect(await db.select().from(savingAccounts)).toHaveLength(2);
    const logs = await db.select().from(auditLogs);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ entityId: opened.id, action: 'saving_account.open' });
  });
});

describe('listEligibleMembers', () => {
  it('is branch-scoped, returns only picker fields, and searches by number or name', async () => {
    const managerRole = await createRole('manager', [VIEW, OPEN]);
    const managerId = await createActor(managerRole, [karnataka]);
    const adminRole = await createRole('admin', [VIEW, OPEN]);
    const adminId = await createActor(adminRole);
    const kaMember = await insertMember(karnataka, 'KA-000001');
    await insertMember(maharashtra, 'MH-000001');

    const scoped = await listEligibleMembers({ page: 1 }, managerId);
    expect(scoped.rows.map((row) => row.memberNo)).toEqual([kaMember.memberNo]);
    expect(scoped.total).toBe(1);
    expect(Object.keys(scoped.rows[0]!).sort()).toEqual(['id', 'memberNo', 'name']);
    expect((await listEligibleMembers({ page: 1 }, adminId)).total).toBe(2);
    expect(
      (await listEligibleMembers({ search: 'mh-000', page: 1 }, adminId)).rows.map(
        (row) => row.memberNo,
      ),
    ).toEqual(['MH-000001']);
    expect((await listEligibleMembers({ search: 'member ka', page: 1 }, adminId)).total).toBe(1);
  });

  it('works for a savings-only actor without member.view, and denies without savings.open', async () => {
    const savingsRole = await createRole('savings-only', [VIEW, OPEN]);
    const savingsId = await createActor(savingsRole, [karnataka]);
    await insertMember(karnataka, 'KA-000001');
    expect((await listEligibleMembers({ page: 1 }, savingsId)).total).toBe(1);

    const viewerRole = await createRole('viewer', [VIEW]);
    const viewerId = await createActor(viewerRole, [karnataka]);
    await expect(listEligibleMembers({ page: 1 }, viewerId)).rejects.toBeInstanceOf(ForbiddenError);
  });
});

const ZERO_MONEY_ROWS = { transactions: 0, vouchers: 0, entries: 0, audit: 0 };

describe('deposit', () => {
  it('fails closed on a fresh database with no verified rules and writes nothing', async () => {
    const actorId = await createTransactor();
    const account = await insertAccount(karnataka, 'KA-000001');
    await insertPostingAccounts(karnataka);

    await expect(deposit({ accountId: account.id, paise: 500n }, actorId)).rejects.toBeInstanceOf(
      RulesNotVerifiedError,
    );
    expect(await moneyRowCounts()).toEqual(ZERO_MONEY_ROWS);
    const [unchanged] = await db
      .select()
      .from(savingAccounts)
      .where(eq(savingAccounts.id, account.id));
    expect(unchanged!.balancePaise).toBe(0n);
  });

  it('posts a deposit, raises the balance and appends the transaction audit row', async () => {
    const actorId = await createTransactor();
    const account = await insertAccount(karnataka, 'KA-000001');
    await verifyRules(karnataka);
    await insertPostingAccounts(karnataka);

    const result = await deposit(
      { accountId: account.id, paise: 25000n, memo: 'Cash deposit' },
      actorId,
    );

    expect(result.balancePaise).toBe(25000n);
    expect(result.transactionId).toEqual(expect.any(String));
    const [transaction] = await db.select().from(savingTransactions);
    expect(transaction).toMatchObject({
      accountId: account.id,
      branchId: karnataka,
      type: 'deposit',
      paise: 25000n,
      actorId,
    });
    expect(transaction!.voucherId).toEqual(expect.any(String));
    const [updated] = await db
      .select()
      .from(savingAccounts)
      .where(eq(savingAccounts.id, account.id));
    expect(updated!.balancePaise).toBe(25000n);

    const logs = await db.select().from(auditLogs);
    expect(logs).toHaveLength(2);
    expect(logs.map((log) => log.action).sort()).toEqual([
      'saving_transaction.deposit',
      'voucher.post',
    ]);
    const log = logs.find((row) => row.action === 'saving_transaction.deposit')!;
    expect(log).toMatchObject({
      actorId,
      branchId: karnataka,
      entityType: 'saving_transaction',
      entityId: transaction!.id,
    });
    expect(log.after).toMatchObject({
      type: 'deposit',
      paise: '25000',
      balancePaise: '25000',
    });
  });

  it('preserves odd paise exactly through a deposit and a withdrawal', async () => {
    const actorId = await createTransactor();
    const account = await insertAccount(karnataka, 'KA-000001');
    await verifyRules(karnataka);
    await insertPostingAccounts(karnataka);

    const credited = await deposit({ accountId: account.id, paise: 12345n }, actorId);
    const debited = await withdraw({ accountId: account.id, paise: 45n }, actorId);

    expect(credited.balancePaise).toBe(12345n);
    expect(debited.balancePaise).toBe(12300n);
    const amounts = (await db.select().from(ledgerEntries))
      .map((entry) => entry.paise)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    expect(amounts).toEqual([45n, 45n, 12345n, 12345n]);
  });

  it('creates missing posting accounts inside the transaction for a newer branch', async () => {
    const actorId = await createTransactor([maharashtra]);
    const account = await insertAccount(maharashtra, 'MH-000001');
    await verifyRules(maharashtra);
    expect(await db.select().from(ledgerAccounts)).toHaveLength(0);

    const result = await deposit({ accountId: account.id, paise: 777n }, actorId);

    expect(result.balancePaise).toBe(777n);
    const accounts = await db
      .select()
      .from(ledgerAccounts)
      .where(eq(ledgerAccounts.branchId, maharashtra));
    expect(accounts.map((row) => row.code).sort()).toEqual(['CASH', 'SAVINGS_LIABILITY']);
    expect(accounts.find((row) => row.code === 'CASH')!.type).toBe('asset');
    expect(accounts.find((row) => row.code === 'SAVINGS_LIABILITY')!.type).toBe('liability');
    const entries = await db.select().from(ledgerEntries);
    expect(entries).toHaveLength(2);
    expect(entries[0]!.paise).toBe(777n);
    expect(entries[1]!.paise).toBe(777n);
  });

  it('denies an actor without savings.transact and writes nothing', async () => {
    const viewerId = await createActor(await createRole('savings-clerk', [VIEW, OPEN]), [karnataka]);
    const account = await insertAccount(karnataka, 'KA-000001');
    await verifyRules(karnataka);
    await insertPostingAccounts(karnataka);

    await expect(deposit({ accountId: account.id, paise: 100n }, viewerId)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(withdraw({ accountId: account.id, paise: 100n }, viewerId)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect(await moneyRowCounts()).toEqual(ZERO_MONEY_ROWS);
  });

  it('denies an actor scoped to another branch even when rules are verified', async () => {
    const outsiderId = await createTransactor([maharashtra]);
    const account = await insertAccount(karnataka, 'KA-000001');
    await verifyRules(karnataka);
    await insertPostingAccounts(karnataka);

    await expect(deposit({ accountId: account.id, paise: 100n }, outsiderId)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(
      withdraw({ accountId: account.id, paise: 100n }, outsiderId),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(await moneyRowCounts()).toEqual(ZERO_MONEY_ROWS);
  });

  it('rejects non-positive amounts and writes nothing', async () => {
    const actorId = await createTransactor();
    const account = await insertAccount(karnataka, 'KA-000001');
    await verifyRules(karnataka);
    await insertPostingAccounts(karnataka);

    await expect(deposit({ accountId: account.id, paise: 0n }, actorId)).rejects.toThrow(
      /positive/i,
    );
    await expect(withdraw({ accountId: account.id, paise: -5n }, actorId)).rejects.toThrow(
      /positive/i,
    );
    await expect(
      deposit({ accountId: account.id, paise: 1 as unknown as bigint }, actorId),
    ).rejects.toThrow();
    expect(await moneyRowCounts()).toEqual(ZERO_MONEY_ROWS);
  });

  it('refuses to move money on a closed account', async () => {
    const actorId = await createTransactor();
    const account = await insertAccount(karnataka, 'KA-000001');
    await db
      .update(savingAccounts)
      .set({ status: 'closed' })
      .where(eq(savingAccounts.id, account.id));
    await verifyRules(karnataka);
    await insertPostingAccounts(karnataka);

    await expect(deposit({ accountId: account.id, paise: 100n }, actorId)).rejects.toBeInstanceOf(
      AccountClosedError,
    );
    await expect(withdraw({ accountId: account.id, paise: 100n }, actorId)).rejects.toBeInstanceOf(
      AccountClosedError,
    );
    expect(await moneyRowCounts()).toEqual(ZERO_MONEY_ROWS);
  });

  it('rolls back the post when the account is closed after the read, before the balance write', async () => {
    const actorId = await createTransactor();
    const account = await insertAccount(karnataka, 'KA-000001');
    await verifyRules(karnataka);
    await insertPostingAccounts(karnataka);

    const seam = vi.mocked(postEntriesInTx);
    const realPost = seam.getMockImplementation();
    if (!realPost) {
      throw new Error('Posting seam has no default implementation');
    }
    seam.mockImplementationOnce(async (tx, input) => {
      // Simulate a concurrent close landing between the account read and the
      // balance UPDATE. The hook writes through tx so it is visible to UPDATE.
      await tx
        .update(savingAccounts)
        .set({ status: 'closed' })
        .where(eq(savingAccounts.id, account.id));
      return realPost(tx, input);
    });

    await expect(deposit({ accountId: account.id, paise: 500n }, actorId)).rejects.toBeInstanceOf(
      AccountClosedError,
    );
    seam.mockClear();

    expect(await moneyRowCounts()).toEqual(ZERO_MONEY_ROWS);
    const [after] = await db
      .select()
      .from(savingAccounts)
      .where(eq(savingAccounts.id, account.id));
    expect(after!.balancePaise).toBe(0n);
    // The whole outer transaction, including the simulated close, rolled back.
    expect(after!.status).toBe('active');
  });

  it('refuses a deposit when savings.transact is revoked after the pre-tx refresh', async () => {
    const actorId = await createTransactor();
    const account = await insertAccount(karnataka, 'KA-000001');
    await verifyRules(karnataka);
    await insertPostingAccounts(karnataka);
    // The pre-transaction cache has the grant and a successful post proves it.
    await deposit({ accountId: account.id, paise: 100n }, actorId);
    const before = await moneyRowCounts();

    await hookRevoke(await revokeGrantHook(actorId, TRANSACT));
    await expect(deposit({ accountId: account.id, paise: 100n }, actorId)).rejects.toBeInstanceOf(
      ForbiddenError,
    );

    expect(await moneyRowCounts()).toEqual(before);
    const [unchanged] = await db
      .select()
      .from(savingAccounts)
      .where(eq(savingAccounts.id, account.id));
    expect(unchanged!.balancePaise).toBe(100n);
    // The in-transaction revocation rolled back with the refused posting.
    const [grant] = await db
      .select({ id: rolePermissions.id })
      .from(rolePermissions)
      .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
      .where(and(eq(permissions.key, TRANSACT)));
    expect(grant).toBeDefined();
  });

  it('refuses a deposit when the branch assignment is removed after the pre-tx refresh', async () => {
    const actorId = await createTransactor();
    const account = await insertAccount(karnataka, 'KA-000001');
    await verifyRules(karnataka);
    await insertPostingAccounts(karnataka);
    await deposit({ accountId: account.id, paise: 100n }, actorId);
    const before = await moneyRowCounts();

    await hookRevoke(revokeBranchHook(actorId, karnataka));
    await expect(deposit({ accountId: account.id, paise: 100n }, actorId)).rejects.toBeInstanceOf(
      ForbiddenError,
    );

    expect(await moneyRowCounts()).toEqual(before);
    const [unchanged] = await db
      .select()
      .from(savingAccounts)
      .where(eq(savingAccounts.id, account.id));
    expect(unchanged!.balancePaise).toBe(100n);
  });
});

describe('withdraw', () => {
  it('refuses a withdrawal beyond the balance with zero rows and no balance change', async () => {
    const actorId = await createTransactor();
    const account = await insertAccount(karnataka, 'KA-000001');
    await verifyRules(karnataka);
    await insertPostingAccounts(karnataka);

    await expect(withdraw({ accountId: account.id, paise: 1n }, actorId)).rejects.toBeInstanceOf(
      InsufficientBalanceError,
    );
    expect(await moneyRowCounts()).toEqual(ZERO_MONEY_ROWS);

    await deposit({ accountId: account.id, paise: 100n }, actorId);
    const before = await moneyRowCounts();
    await expect(withdraw({ accountId: account.id, paise: 101n }, actorId)).rejects.toBeInstanceOf(
      InsufficientBalanceError,
    );
    expect(await moneyRowCounts()).toEqual(before);
    const [after] = await db
      .select()
      .from(savingAccounts)
      .where(eq(savingAccounts.id, account.id));
    expect(after!.balancePaise).toBe(100n);
  });

  it('posts a withdrawal audit row and lowers the balance', async () => {
    const actorId = await createTransactor();
    const account = await insertAccount(karnataka, 'KA-000001');
    await verifyRules(karnataka);
    await insertPostingAccounts(karnataka);
    await deposit({ accountId: account.id, paise: 500n }, actorId);

    const result = await withdraw({ accountId: account.id, paise: 200n }, actorId);

    expect(result.balancePaise).toBe(300n);
    const transaction = (await db.select().from(savingTransactions)).find(
      (row) => row.type === 'withdrawal',
    )!;
    expect(transaction).toMatchObject({
      accountId: account.id,
      branchId: karnataka,
      paise: 200n,
      actorId,
    });
    const log = (await db.select().from(auditLogs)).find(
      (row) => row.action === 'saving_transaction.withdrawal',
    )!;
    expect(log).toMatchObject({
      actorId,
      branchId: karnataka,
      entityType: 'saving_transaction',
      entityId: transaction.id,
    });
    expect(log.after).toMatchObject({ type: 'withdrawal', paise: '200', balancePaise: '300' });
  });

  it('writes one balanced voucher per movement with the correct entry directions', async () => {
    const actorId = await createTransactor();
    const account = await insertAccount(karnataka, 'KA-000001');
    await verifyRules(karnataka);
    await insertPostingAccounts(karnataka);

    await deposit({ accountId: account.id, paise: 900n }, actorId);
    await withdraw({ accountId: account.id, paise: 400n }, actorId);

    const codeById = new Map((await db.select().from(ledgerAccounts)).map((row) => [row.id, row.code]));
    const transactions = await db.select().from(savingTransactions);
    const allVouchers = await db.select().from(vouchers);
    const allEntries = await db.select().from(ledgerEntries);
    expect(allVouchers).toHaveLength(2);
    expect(allEntries).toHaveLength(4);

    const directionCode = (voucherId: string, direction: string) => {
      const entry = allEntries.find(
        (row) => row.voucherId === voucherId && row.direction === direction,
      )!;
      return codeById.get(entry.accountId);
    };
    for (const transaction of transactions) {
      const entries = allEntries.filter((entry) => entry.voucherId === transaction.voucherId);
      expect(entries).toHaveLength(2);
      const debit = entries.find((entry) => entry.direction === 'debit')!;
      const credit = entries.find((entry) => entry.direction === 'credit')!;
      expect(debit.paise).toBe(credit.paise);
      expect(debit.paise).toBe(transaction.paise);
      expect(allVouchers.find((voucher) => voucher.id === transaction.voucherId)!.memo).toContain(
        account.accountNo,
      );
    }
    const credited = transactions.find((row) => row.type === 'deposit')!;
    const debited = transactions.find((row) => row.type === 'withdrawal')!;
    expect(directionCode(credited.voucherId, 'debit')).toBe('CASH');
    expect(directionCode(credited.voucherId, 'credit')).toBe('SAVINGS_LIABILITY');
    expect(directionCode(debited.voucherId, 'debit')).toBe('SAVINGS_LIABILITY');
    expect(directionCode(debited.voucherId, 'credit')).toBe('CASH');
  });
});

describe('idempotent savings postings', () => {
  it('posts a deposit once when the same request id is retried', async () => {
    const actorId = await createTransactor();
    const account = await insertAccount(karnataka, 'KA-000001');
    await verifyRules(karnataka);
    await insertPostingAccounts(karnataka);
    const requestId = randomUUID();

    const first = await deposit({ accountId: account.id, paise: 100n, requestId }, actorId);
    const retry = await deposit({ accountId: account.id, paise: 100n, requestId }, actorId);

    expect(retry.transactionId).toBe(first.transactionId);
    expect(retry.balancePaise).toBe(100n);
    expect(await db.select().from(savingTransactions)).toHaveLength(1);
    expect(await db.select().from(vouchers)).toHaveLength(1);
    expect(await db.select().from(ledgerEntries)).toHaveLength(2);
    const postingAudits = (await db.select().from(auditLogs)).filter(
      (row) => row.action === 'saving_transaction.deposit',
    );
    expect(postingAudits).toHaveLength(1);
    const [updated] = await db
      .select()
      .from(savingAccounts)
      .where(eq(savingAccounts.id, account.id));
    expect(updated!.balancePaise).toBe(100n);
  });

  it('refuses an idempotent retry while the branch go-live gate is closed', async () => {
    const actorId = await createTransactor();
    const account = await insertAccount(karnataka, 'KA-000001');
    await verifyRules(karnataka);
    await insertPostingAccounts(karnataka);
    const requestId = randomUUID();

    const first = await deposit({ accountId: account.id, paise: 100n, requestId }, actorId);

    // Close the branch go-live gate after the original posting committed.
    await db.delete(ruleConfigs).where(eq(ruleConfigs.branchId, karnataka));

    // The retry must re-run the gate; the replay short-circuit must not be
    // able to serve a movement that the current gate state no longer permits.
    await expect(
      deposit({ accountId: account.id, paise: 100n, requestId }, actorId),
    ).rejects.toBeInstanceOf(RulesNotVerifiedError);
    expect(await db.select().from(savingTransactions)).toHaveLength(1);
  });

  it('posts twice when the request ids differ', async () => {
    const actorId = await createTransactor();
    const account = await insertAccount(karnataka, 'KA-000001');
    await verifyRules(karnataka);
    await insertPostingAccounts(karnataka);

    const first = await deposit(
      { accountId: account.id, paise: 100n, requestId: randomUUID() },
      actorId,
    );
    const second = await deposit(
      { accountId: account.id, paise: 100n, requestId: randomUUID() },
      actorId,
    );

    expect(second.transactionId).not.toBe(first.transactionId);
    expect(second.balancePaise).toBe(200n);
    expect(await db.select().from(savingTransactions)).toHaveLength(2);
    const [updated] = await db
      .select()
      .from(savingAccounts)
      .where(eq(savingAccounts.id, account.id));
    expect(updated!.balancePaise).toBe(200n);
  });

  it('allows the same request id on a different account', async () => {
    const actorId = await createTransactor();
    const first = await insertAccount(karnataka, 'KA-000001');
    const second = await insertAccount(karnataka, 'KB-000001');
    await verifyRules(karnataka);
    await insertPostingAccounts(karnataka);
    const requestId = randomUUID();

    const firstPost = await deposit({ accountId: first.id, paise: 100n, requestId }, actorId);
    const secondPost = await deposit({ accountId: second.id, paise: 100n, requestId }, actorId);

    expect(secondPost.transactionId).not.toBe(firstPost.transactionId);
    expect(await db.select().from(savingTransactions)).toHaveLength(2);
    const balances = await db
      .select({ accountId: savingAccounts.id, balancePaise: savingAccounts.balancePaise })
      .from(savingAccounts);
    expect(
      balances.sort((a, b) => a.accountId.localeCompare(b.accountId)).map((row) => row.balancePaise),
    ).toEqual([100n, 100n]);
  });

  it('posts twice when no request id is supplied', async () => {
    const actorId = await createTransactor();
    const account = await insertAccount(karnataka, 'KA-000001');
    await verifyRules(karnataka);
    await insertPostingAccounts(karnataka);

    const first = await deposit({ accountId: account.id, paise: 100n }, actorId);
    const second = await deposit({ accountId: account.id, paise: 100n }, actorId);

    expect(second.transactionId).not.toBe(first.transactionId);
    expect(second.balancePaise).toBe(200n);
    expect(await db.select().from(savingTransactions)).toHaveLength(2);
  });
});

describe('listTransactions', () => {
  it('shows only the requested account, refuses other branches and requires savings.view', async () => {
    const actorId = await createTransactor([karnataka, maharashtra]);
    const scopedId = await createActor(await createRole('ka-viewer', [VIEW]), [karnataka]);
    const outsiderId = await createActor(await createRole('mh-viewer', [VIEW]), [maharashtra]);
    const noViewId = await createActor(await createRole('transact-only', [TRANSACT]), [karnataka]);
    const kaAccount = await insertAccount(karnataka, 'KA-000001');
    const mhAccount = await insertAccount(maharashtra, 'MH-000001');
    await verifyRules(karnataka);
    await verifyRules(maharashtra);
    await insertPostingAccounts(karnataka);
    await insertPostingAccounts(maharashtra);

    await deposit({ accountId: kaAccount.id, paise: 120n }, actorId);
    await withdraw({ accountId: kaAccount.id, paise: 20n }, actorId);
    await deposit({ accountId: mhAccount.id, paise: 999n }, actorId);

    const { rows, total } = await listTransactions(kaAccount.id, actorId);
    expect(total).toBe(2);
    expect(rows).toHaveLength(2);
    expect(rows.every((row) => row.accountId === kaAccount.id)).toBe(true);
    expect(rows.find((row) => row.type === 'deposit')!.paise).toBe(120n);
    expect(rows.find((row) => row.type === 'withdrawal')!.paise).toBe(20n);
    const mhPage = await listTransactions(mhAccount.id, actorId);
    expect(mhPage.total).toBe(1);
    expect(mhPage.rows.map((row) => row.paise)).toEqual([999n]);
    await expect(listTransactions(mhAccount.id, scopedId)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(listTransactions(kaAccount.id, outsiderId)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(listTransactions(kaAccount.id, noViewId)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(listTransactions(randomUUID(), actorId)).rejects.toThrow(/account not found/i);
  });

  it('paginates oldest first with a full total count', async () => {
    const actorId = await createActor(await createRole('pages-viewer', [VIEW]), [karnataka]);
    const account = await insertAccount(karnataka, 'KA-000001');
    const base = Date.parse('2026-01-01T00:00:00.000Z');
    const insertedVouchers = await db
      .insert(vouchers)
      .values(
        Array.from({ length: 31 }, (_, index) => ({
          branchId: karnataka,
          voucherNo: `PV-${index}`,
          memo: `Memo ${index}`,
        })),
      )
      .returning({ id: vouchers.id });
    await db.insert(savingTransactions).values(
      insertedVouchers.map((voucher, index) => ({
        branchId: karnataka,
        accountId: account.id,
        voucherId: voucher.id,
        type: 'deposit' as const,
        paise: 1n,
        actorId,
        createdAt: new Date(base + index * 1000),
      })),
    );

    const first = await listTransactions(account.id, actorId, 1);
    expect(first.total).toBe(31);
    expect(first.rows).toHaveLength(30);
    expect(first.rows[0]!.memo).toBe('Memo 0');

    const second = await listTransactions(account.id, actorId, 2);
    expect(second.total).toBe(31);
    expect(second.rows).toHaveLength(1);
    expect(second.rows[0]!.memo).toBe('Memo 30');

    const third = await listTransactions(account.id, actorId, 3);
    expect(third.total).toBe(31);
    expect(third.rows).toHaveLength(0);
  });

  it('carries the voucher memo on originals and the reversal reason on corrections', async () => {
    const posterId = await createTransactor();
    const reverserId = await createReverser();
    const account = await insertAccount(karnataka, 'KA-000001');
    await verifyRules(karnataka);
    await insertPostingAccounts(karnataka);

    await deposit(
      { accountId: account.id, paise: 500n, memo: 'Rent for December' },
      posterId,
    );
    const posted = await listTransactions(account.id, posterId);
    const original = posted.rows.find((row) => row.type === 'deposit')!;
    expect(original.memo).toContain('Rent for December');

    const reversal = await reverseSavingTransaction(original.id, 'Posted twice', reverserId);
    const history = await listTransactions(account.id, posterId);
    expect(history.total).toBe(2);
    const correction = history.rows.find((row) => row.type === 'reversal')!;
    expect(correction.reason).toBe('Posted twice');
    expect(await listTransactionReversals(account.id, reverserId)).toEqual({
      [original.voucherId]: { id: reversal.transactionId, reason: 'Posted twice' },
    });
  });
});

describe('reverseSavingTransaction', () => {
  it('restores the balance, appends a linked reversal voucher and never mutates the original', async () => {
    const posterId = await createTransactor();
    const reverserId = await createReverser();
    const account = await insertAccount(karnataka, 'KA-000001');
    await verifyRules(karnataka);
    await insertPostingAccounts(karnataka);
    await deposit({ accountId: account.id, paise: 25000n, memo: 'Cash deposit' }, posterId);

    const [original] = await db.select().from(savingTransactions);
    const originalSnapshot = { ...original! };
    const [originalVoucher] = await db.select().from(vouchers);
    const voucherSnapshot = { ...originalVoucher! };
    const originalEntries = await db.select().from(ledgerEntries);
    const entrySnapshots = originalEntries.map((entry) => ({ ...entry }));
    const reason = 'Cash deposit entered twice';

    const result = await reverseSavingTransaction(original!.id, reason, reverserId);
    expect(result.transactionId).toEqual(expect.any(String));

    const all = await db.select().from(savingTransactions);
    expect(all).toHaveLength(2);
    const reversal = all.find((row) => row.id === result.transactionId)!;
    expect(reversal).toMatchObject({
      accountId: account.id,
      branchId: karnataka,
      type: 'reversal',
      paise: -25000n,
      actorId: reverserId,
    });
    expect(reversal.voucherId).not.toBe(original!.voucherId);
    expect(all.find((row) => row.id === original!.id)).toEqual(originalSnapshot);

    const allVouchers = await db.select().from(vouchers);
    const reversalVoucher = allVouchers.find((row) => row.id === reversal.voucherId)!;
    expect(reversalVoucher).toMatchObject({
      branchId: karnataka,
      reversalOf: original!.voucherId,
      actorId: reverserId,
    });
    expect(reversalVoucher.memo).toContain(reason);
    expect(allVouchers.find((row) => row.id === original!.voucherId)).toEqual(voucherSnapshot);
    expect(vi.mocked(reverseVoucherInTx)).toHaveBeenCalledWith(
      expect.anything(),
      original!.voucherId,
      reason,
      reverserId,
    );

    const codeById = new Map((await db.select().from(ledgerAccounts)).map((row) => [row.id, row.code]));
    const reversalEntries = (await db.select().from(ledgerEntries)).filter(
      (row) => row.voucherId === reversal.voucherId,
    );
    expect(reversalEntries).toHaveLength(2);
    expect(reversalEntries.every((row) => row.paise === 25000n)).toBe(true);
    expect(reversalEntries.find((row) => codeById.get(row.accountId) === 'CASH')!.direction).toBe(
      'credit',
    );
    expect(
      reversalEntries.find((row) => codeById.get(row.accountId) === 'SAVINGS_LIABILITY')!.direction,
    ).toBe('debit');
    expect(
      (await db.select().from(ledgerEntries)).filter((row) =>
        entrySnapshots.some((entry) => entry.id === row.id),
      ),
    ).toEqual(entrySnapshots);

    const [updated] = await db
      .select()
      .from(savingAccounts)
      .where(eq(savingAccounts.id, account.id));
    expect(updated!.balancePaise).toBe(0n);
    expect(await listTransactionReversals(account.id, reverserId)).toEqual({
      [original!.voucherId]: { id: reversal.id, reason },
    });

    const logs = await db.select().from(auditLogs);
    const reversalLog = logs.find((row) => row.action === 'saving_transaction.reversal')!;
    expect(reversalLog).toMatchObject({
      actorId: reverserId,
      branchId: karnataka,
      entityType: 'saving_transaction',
      entityId: reversal.id,
    });
    expect(reversalLog.after).toMatchObject({
      type: 'reversal',
      paise: '-25000',
      balancePaise: '0',
      originalTransactionId: original!.id,
      originalVoucherId: original!.voucherId,
      voucherId: reversal.voucherId,
      reason,
    });
    expect(logs.map((row) => row.action).sort()).toEqual([
      'saving_transaction.deposit',
      'saving_transaction.reversal',
      'voucher.post',
      'voucher.reverse',
    ]);
  });

  it('credits the balance back when a withdrawal is reversed', async () => {
    const actorId = await createTransactor();
    const reverserId = await createReverser();
    const account = await insertAccount(karnataka, 'KA-000001');
    await verifyRules(karnataka);
    await insertPostingAccounts(karnataka);
    await deposit({ accountId: account.id, paise: 100n }, actorId);
    await withdraw({ accountId: account.id, paise: 40n }, actorId);
    const withdrawal = (await db.select().from(savingTransactions)).find(
      (row) => row.type === 'withdrawal',
    )!;

    const result = await reverseSavingTransaction(withdrawal.id, 'Wrong withdrawal', reverserId);

    const reversal = (await db.select().from(savingTransactions)).find(
      (row) => row.id === result.transactionId,
    )!;
    // The appended row negates the original amount; the balance credit is
    // derived from the original type, so the withdrawal is undone.
    expect(reversal.paise).toBe(-withdrawal.paise);
    const [updated] = await db
      .select()
      .from(savingAccounts)
      .where(eq(savingAccounts.id, account.id));
    expect(updated!.balancePaise).toBe(100n);
    expect((await db.select().from(savingTransactions)).find((row) => row.id === withdrawal.id)).toEqual(
      withdrawal,
    );
  });

  it('denies an actor without savings.reverse and one scoped to another branch', async () => {
    const actorId = await createTransactor();
    const noReverseId = await createTransactor();
    const outsiderId = await createReverser([maharashtra]);
    const account = await insertAccount(karnataka, 'KA-000001');
    await verifyRules(karnataka);
    await insertPostingAccounts(karnataka);
    await deposit({ accountId: account.id, paise: 250n }, actorId);
    const [transaction] = await db.select().from(savingTransactions);
    const before = await moneyRowCounts();

    await expect(reverseSavingTransaction(transaction!.id, 'Mistake', noReverseId)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(reverseSavingTransaction(transaction!.id, 'Mistake', outsiderId)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect(await moneyRowCounts()).toEqual(before);
    const [unchanged] = await db
      .select()
      .from(savingAccounts)
      .where(eq(savingAccounts.id, account.id));
    expect(unchanged!.balancePaise).toBe(250n);
  });

  it('refuses a reversal when savings.reverse is revoked after the pre-tx refresh', async () => {
    const actorId = await createTransactor();
    const reverserId = await createReverser();
    const account = await insertAccount(karnataka, 'KA-000001');
    await verifyRules(karnataka);
    await insertPostingAccounts(karnataka);
    await deposit({ accountId: account.id, paise: 250n }, actorId);
    const [transaction] = await db.select().from(savingTransactions);
    const before = await moneyRowCounts();

    await hookRevoke(await revokeGrantHook(reverserId, REVERSE));
    await expect(
      reverseSavingTransaction(transaction!.id, 'Mistake', reverserId),
    ).rejects.toBeInstanceOf(ForbiddenError);

    expect(await moneyRowCounts()).toEqual(before);
    const [unchanged] = await db
      .select()
      .from(savingAccounts)
      .where(eq(savingAccounts.id, account.id));
    expect(unchanged!.balancePaise).toBe(250n);
    expect(await listTransactionReversals(account.id, reverserId)).toEqual({});
  });

  it('rejects a second reversal of the same transaction', async () => {
    const actorId = await createTransactor();
    const reverserId = await createReverser();
    const account = await insertAccount(karnataka, 'KA-000001');
    await verifyRules(karnataka);
    await insertPostingAccounts(karnataka);
    await deposit({ accountId: account.id, paise: 500n }, actorId);
    const [transaction] = await db.select().from(savingTransactions);

    await reverseSavingTransaction(transaction!.id, 'Duplicate deposit', reverserId);
    const before = await moneyRowCounts();

    await expect(
      reverseSavingTransaction(transaction!.id, 'Duplicate deposit again', reverserId),
    ).rejects.toBeInstanceOf(TransactionAlreadyReversedError);
    expect(await moneyRowCounts()).toEqual(before);
    expect(await db.select().from(savingTransactions)).toHaveLength(2);
    const [updated] = await db
      .select()
      .from(savingAccounts)
      .where(eq(savingAccounts.id, account.id));
    expect(updated!.balancePaise).toBe(0n);
  });

  it('rejects reversing a correction row and leaves the balance and rows unchanged', async () => {
    const actorId = await createTransactor();
    const reverserId = await createReverser();
    const account = await insertAccount(karnataka, 'KA-000001');
    await verifyRules(karnataka);
    await insertPostingAccounts(karnataka);

    const deposited = await deposit({ accountId: account.id, paise: 100n }, actorId);
    const originalId = deposited.transactionId;
    const reversal = await reverseSavingTransaction(originalId, 'Mistake', reverserId);
    const reversalId = reversal.transactionId;
    const before = await moneyRowCounts();
    const [afterReversal] = await db
      .select()
      .from(savingAccounts)
      .where(eq(savingAccounts.id, account.id));
    expect(afterReversal!.balancePaise).toBe(0n);

    await expect(
      reverseSavingTransaction(reversalId, 'Second correction', reverserId),
    ).rejects.toBeInstanceOf(ReversalOfReversalError);

    expect(await moneyRowCounts()).toEqual(before);
    const [unchanged] = await db
      .select()
      .from(savingAccounts)
      .where(eq(savingAccounts.id, account.id));
    expect(unchanged!.balancePaise).toBe(0n);
  });

  it('rolls back the reversal voucher, row and balance when a later write fails', async () => {
    const actorId = await createTransactor();
    const reverserId = await createReverser();
    const account = await insertAccount(karnataka, 'KA-000001');
    await verifyRules(karnataka);
    await insertPostingAccounts(karnataka);
    await deposit({ accountId: account.id, paise: 700n }, actorId);
    const [transaction] = await db.select().from(savingTransactions);
    const before = await moneyRowCounts();

    auditFailure.enabled = true;
    try {
      await expect(
        reverseSavingTransaction(transaction!.id, 'Bad entry', reverserId),
      ).rejects.toThrow(/simulated audit failure/);
    } finally {
      auditFailure.enabled = false;
    }

    expect(await moneyRowCounts()).toEqual(before);
    const [unchanged] = await db
      .select()
      .from(savingAccounts)
      .where(eq(savingAccounts.id, account.id));
    expect(unchanged!.balancePaise).toBe(700n);
    expect(await listTransactionReversals(account.id, reverserId)).toEqual({});
  });

  it('refuses a reversal that would drive the balance below zero and writes nothing', async () => {
    const actorId = await createTransactor();
    const reverserId = await createReverser();
    const account = await insertAccount(karnataka, 'KA-000001');
    await verifyRules(karnataka);
    await insertPostingAccounts(karnataka);
    await deposit({ accountId: account.id, paise: 100n }, actorId);
    await withdraw({ accountId: account.id, paise: 90n }, actorId);
    const depositRow = (await db.select().from(savingTransactions)).find(
      (row) => row.type === 'deposit',
    )!;
    const before = await moneyRowCounts();

    await expect(
      reverseSavingTransaction(depositRow.id, 'Deposit was wrong', reverserId),
    ).rejects.toBeInstanceOf(InsufficientBalanceError);
    expect(await moneyRowCounts()).toEqual(before);
    const [unchanged] = await db
      .select()
      .from(savingAccounts)
      .where(eq(savingAccounts.id, account.id));
    expect(unchanged!.balancePaise).toBe(10n);
  });

  it('fails closed when the branch rules are not verified and rejects a blank reason', async () => {
    const actorId = await createTransactor();
    const reverserId = await createReverser();
    const account = await insertAccount(karnataka, 'KA-000001');
    await verifyRules(karnataka);
    await insertPostingAccounts(karnataka);
    await deposit({ accountId: account.id, paise: 300n }, actorId);
    const [transaction] = await db.select().from(savingTransactions);
    await db.delete(ruleConfigs).where(eq(ruleConfigs.branchId, karnataka));
    const before = await moneyRowCounts();

    await expect(
      reverseSavingTransaction(transaction!.id, '   ', reverserId),
    ).rejects.toThrow(/reason/i);
    await expect(reverseSavingTransaction(transaction!.id, 'Mistake', reverserId)).rejects.toBeInstanceOf(
      RulesNotVerifiedError,
    );
    expect(await moneyRowCounts()).toEqual(before);
  });
});

describe('Phase 1A reconciliation gate', () => {
  /** Distinct scheme codes so several accounts can share one branch. */
  async function insertReconAccount(branchId: string, accountNo: string) {
    const member = await insertMember(branchId, accountNo);
    const scheme = await insertScheme(branchId, `${accountNo.replace(/-/g, '_')}_REG`);
    const [account] = await db
      .insert(savingAccounts)
      .values({
        branchId,
        memberId: member.id,
        schemeId: scheme.id,
        accountNo,
        status: 'active',
        balancePaise: 0n,
        openedOn: '2026-01-01',
      })
      .returning();
    return account!;
  }

  /** Independent signed-sum calculation: credits add, debits subtract. */
  async function signedLiabilityPaise(accountId: string, branchId: string): Promise<bigint> {
    const [liability] = await db
      .select()
      .from(ledgerAccounts)
      .where(and(eq(ledgerAccounts.branchId, branchId), eq(ledgerAccounts.code, 'SAVINGS_LIABILITY')));
    const rows = await db
      .select({ voucherId: savingTransactions.voucherId })
      .from(savingTransactions)
      .where(eq(savingTransactions.accountId, accountId));
    const voucherIds = rows.map((row) => row.voucherId);
    if (voucherIds.length === 0) {
      return 0n;
    }
    const entries = await db
      .select()
      .from(ledgerEntries)
      .where(and(inArray(ledgerEntries.voucherId, voucherIds), eq(ledgerEntries.accountId, liability!.id)));
    return entries.reduce(
      (sum, entry) => (entry.direction === 'credit' ? sum + entry.paise : sum - entry.paise),
      0n,
    );
  }

  it('matches every balance to its voucher entries and refuses a stale balance without repairing it', async () => {
    const actorId = await createTransactor();
    const reverserId = await createReverser();
    // A viewer with both branches lets the list see every account, like the
    // dashboard count does for a session actor with branch access.
    const viewerId = await createActor(await createRole('all-branch-viewer', [VIEW]), [
      karnataka,
      maharashtra,
    ]);
    const first = await insertReconAccount(karnataka, 'KA-000001');
    const second = await insertReconAccount(karnataka, 'KA-000002');
    await insertReconAccount(maharashtra, 'MH-000001');
    await verifyRules(karnataka);
    await insertPostingAccounts(karnataka);

    await deposit({ accountId: first.id, paise: 12345n }, actorId);
    await withdraw({ accountId: first.id, paise: 345n }, actorId);
    await deposit({ accountId: second.id, paise: 500n }, actorId);
    const withdrawal = (await db.select().from(savingTransactions)).find(
      (row) => row.type === 'withdrawal',
    )!;
    await reverseSavingTransaction(withdrawal.id, 'Wrong withdrawal', reverserId);

    const accounts = await listAccounts({ page: 1 }, viewerId);
    expect(accounts.total).toBe(3);
    expect(
      await Promise.all(
        accounts.rows.map(async (account) => [
          account.accountNo,
          account.balancePaise,
          await signedLiabilityPaise(account.id, account.branchId),
        ] as const),
      ),
    ).toEqual([
      ['KA-000001', 12345n, 12345n],
      ['KA-000002', 500n, 500n],
      ['MH-000001', 0n, 0n],
    ]);
    await expect(assertSavingsBalancesReconciled(accounts.rows)).resolves.toBeUndefined();

    // A stale cached balance must fail the gate, and the gate must not repair it.
    await db
      .update(savingAccounts)
      .set({ balancePaise: 12344n })
      .where(eq(savingAccounts.id, first.id));
    const stale = await listAccounts({ page: 1 }, viewerId);
    await expect(assertSavingsBalancesReconciled(stale.rows)).rejects.toThrow(
      /KA-000001 does not reconcile/,
    );
    const [unchanged] = await db
      .select()
      .from(savingAccounts)
      .where(eq(savingAccounts.id, first.id));
    expect(unchanged!.balancePaise).toBe(12344n);
  });
});
