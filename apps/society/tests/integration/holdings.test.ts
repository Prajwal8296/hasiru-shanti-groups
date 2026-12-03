import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  auditLogs,
  branches,
  db,
  form15Records,
  ledgerAccounts,
  ledgerEntries,
  members,
  minors,
  permissions,
  rolePermissions,
  roles,
  ruleConfigs,
  shareCertificates,
  shareHoldings,
  shareTransfers,
  society,
  userBranches,
  users,
  vouchers,
} from '../../src/db';
import {
  createMinor,
  form15Schema,
  InsufficientSharesError,
  issueShareCertificate,
  listForm15Records,
  listMinors,
  listShareCertificates,
  listShareHoldings,
  listShareTransfers,
  memberShareBalanceInTx,
  minorSchema,
  recordForm15,
  recordShareHolding,
  recordShareTransfer,
  shareCertificateSchema,
  shareHoldingSchema,
  shareTransferSchema,
} from '../../src/lib/holdings/service';
import { ForbiddenError, invalidatePermissionCache } from '../../src/lib/rbac/guards';
import { PERMISSIONS } from '../../src/lib/rbac/permissions';
import { RulesNotVerifiedError } from '../../src/lib/rules/gate';
import { createTestDb } from '../helpers/db';

let closeDb: () => Promise<void>;
let karnataka: string;
let maharashtra: string;

const VIEW = PERMISSIONS.MEMBER_VIEW;
const CREATE = PERMISSIONS.MEMBER_CREATE;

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

async function createWriter(): Promise<string> {
  const roleId = await createRole('collector', [VIEW, CREATE]);
  return createActor(roleId, [karnataka]);
}

/** Direct insert keeps the audit table free for assertions about holdings. */
async function verifyRules(branchId: string): Promise<void> {
  await db.insert(ruleConfigs).values({ branchId, verifiedAt: new Date() });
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

async function insertMember(branchId: string, memberNo: string, name: string) {
  const [member] = await db
    .insert(members)
    .values({
      branchId,
      memberNo,
      name,
      enrollDate: '2026-01-15',
      mobile: '9876543210',
    })
    .returning();
  return member!;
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
});

afterEach(async () => {
  invalidatePermissionCache();
  await closeDb();
});

describe('input validation', () => {
  it('rejects malformed records before any write', () => {
    expect(minorSchema.safeParse({ memberId: randomUUID(), name: '' }).success).toBe(false);
    expect(minorSchema.safeParse({ memberId: randomUUID(), name: 'Child', dateOfBirth: '15-01-2020' }).success).toBe(false);
    expect(
      shareHoldingSchema.safeParse({
        memberId: randomUUID(),
        shares: 0,
        faceValuePaise: '100',
      }).success,
    ).toBe(false);
    expect(
      shareHoldingSchema.safeParse({
        memberId: randomUUID(),
        shares: 1,
        faceValuePaise: '0',
      }).success,
    ).toBe(false);
    expect(
      shareCertificateSchema.safeParse({ memberId: randomUUID(), certificateNo: '', shares: 1 }).success,
    ).toBe(false);
    expect(
      shareTransferSchema.safeParse({
        fromMemberId: randomUUID(),
        toMemberId: randomUUID(),
        shares: 1.5,
      }).success,
    ).toBe(false);
    expect(
      shareTransferSchema.safeParse({
        fromMemberId: randomUUID(),
        toMemberId: randomUUID(),
        shares: 1,
      }).success,
    ).toBe(true);
    expect(
      form15Schema.safeParse({
        memberId: randomUUID(),
        financialYear: '2025-26',
        formType: '15Q',
      }).success,
    ).toBe(false);
    expect(
      form15Schema.safeParse({
        memberId: randomUUID(),
        financialYear: '2025-26',
        formType: '15G',
      }).success,
    ).toBe(true);
  });
});

describe('minors', () => {
  it('links a minor to its member, audits the insert and lists only in-scope branches', async () => {
    const actorId = await createWriter();
    const adminId = await createActor(await createRole('admin', [VIEW, CREATE]), []);
    const inside = await insertMember(karnataka, 'KA-000001', 'Anita Rao');
    const outside = await insertMember(maharashtra, 'MH-000001', 'Sunita Rao');

    const created = await createMinor(
      { memberId: inside.id, name: 'Riya Rao', dateOfBirth: '2015-04-02', relation: 'Daughter' },
      actorId,
    );
    await createMinor({ memberId: outside.id, name: 'Outsider' }, adminId);

    expect(created).toMatchObject({
      memberId: inside.id,
      branchId: karnataka,
      name: 'Riya Rao',
      dateOfBirth: '2015-04-02',
      relation: 'Daughter',
    });
    expect((await listMinors(actorId)).map((row) => row.name)).toEqual(['Riya Rao']);
    expect(await listMinors(adminId)).toHaveLength(2);
    const logs = await db.select().from(auditLogs);
    expect(logs).toHaveLength(2);
    expect(logs[0]).toMatchObject({
      actorId,
      branchId: karnataka,
      action: 'minor.create',
      entityType: 'minor',
      entityId: created.id,
      before: null,
    });
    expect(logs[0]!.after).toMatchObject({ memberId: inside.id, name: 'Riya Rao' });
  });

  it('rejects an unknown member, an out-of-scope member and an unauthorized actor', async () => {
    const actorId = await createWriter();
    const viewerId = await createActor(await createRole('viewer', [VIEW]), [karnataka]);
    const outside = await insertMember(maharashtra, 'MH-000001', 'Outside');

    await expect(createMinor({ memberId: randomUUID(), name: 'Unknown' }, actorId)).rejects
      .toThrow(/member/i);
    await expect(createMinor({ memberId: outside.id, name: 'Outsider' }, actorId)).rejects
      .toBeInstanceOf(ForbiddenError);
    const inside = await insertMember(karnataka, 'KA-000001', 'Inside');
    await expect(createMinor({ memberId: inside.id, name: 'No grant' }, viewerId)).rejects
      .toBeInstanceOf(ForbiddenError);
    expect(await db.select().from(minors)).toHaveLength(0);
    expect(await db.select().from(auditLogs)).toHaveLength(0);
  });
});

describe('share holdings', () => {
  it('records integer paise, links the member and lists within the branch scope', async () => {
    const actorId = await createWriter();
    const member = await insertMember(karnataka, 'KA-000001', 'Anita Rao');
    const outside = await insertMember(maharashtra, 'MH-000001', 'Sunita Rao');
    const adminId = await createActor(await createRole('admin', [VIEW, CREATE]), []);
    await verifyRules(maharashtra);
    await recordShareHolding(
      { memberId: outside.id, shares: 2, faceValuePaise: '10000' },
      adminId,
    );

    await verifyRules(karnataka);
    const created = await recordShareHolding(
      { memberId: member.id, shares: 5, faceValuePaise: 10000n },
      actorId,
    );
    expect(created).toMatchObject({
      memberId: member.id,
      branchId: karnataka,
      shares: 5,
      faceValuePaise: 10000n,
      amountPaise: 50000n,
    });
    const rows = await listShareHoldings(actorId);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.amountPaise).toBe(50000n);
    expect(await listShareHoldings(adminId)).toHaveLength(2);
    const logs = await db.select().from(auditLogs);
    expect(logs).toHaveLength(4);
    const recordLog = logs.find(
      (row) => row.action === 'share_holding.record' && row.entityId === created.id,
    );
    expect(recordLog).toMatchObject({
      actorId,
      branchId: karnataka,
      action: 'share_holding.record',
      entityType: 'share_holding',
      entityId: created.id,
    });
  });

  it('denies a non-writer and an out-of-scope member without writing', async () => {
    const actorId = await createWriter();
    const viewerId = await createActor(await createRole('viewer', [VIEW]), [karnataka]);
    const outside = await insertMember(maharashtra, 'MH-000001', 'Outside');
    const input = {
      memberId: outside.id,
      shares: 1,
      faceValuePaise: '100',
    };
    await expect(recordShareHolding(input, actorId)).rejects.toBeInstanceOf(ForbiddenError);
    const inside = await insertMember(karnataka, 'KA-000001', 'Inside');
    await expect(recordShareHolding({ ...input, memberId: inside.id }, viewerId)).rejects
      .toBeInstanceOf(ForbiddenError);
    expect(await db.select().from(shareHoldings)).toHaveLength(0);
  });

  it('computes the amount from shares and face value instead of accepting it', async () => {
    const actorId = await createWriter();
    const member = await insertMember(karnataka, 'KA-000001', 'Anita Rao');

    const parsed = shareHoldingSchema.safeParse({
      memberId: member.id,
      shares: 10,
      faceValuePaise: '1000',
      amountPaise: '1',
    } as unknown as Record<string, unknown>);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data).not.toHaveProperty('amountPaise');
    }

    await verifyRules(karnataka);
    const created = await recordShareHolding(
      { memberId: member.id, shares: 10, faceValuePaise: 1000n },
      actorId,
    );
    expect(created.amountPaise).toBe(10000n);
  });

  it('posts a balanced share-capital voucher and links it to the holding', async () => {
    const actorId = await createWriter();
    const member = await insertMember(karnataka, 'KA-000001', 'Anita Rao');
    await verifyRules(karnataka);

    const created = await recordShareHolding(
      { memberId: member.id, shares: 10, faceValuePaise: 1000n },
      actorId,
    );

    expect(created.voucherId).toEqual(expect.any(String));
    const allVouchers = await db.select().from(vouchers);
    expect(allVouchers).toHaveLength(1);
    expect(allVouchers[0]).toMatchObject({
      id: created.voucherId,
      branchId: karnataka,
      actorId,
    });
    expect(allVouchers[0]!.memo).toContain(member.memberNo);

    const accounts = await db.select().from(ledgerAccounts);
    expect(accounts.map((row) => row.code).sort()).toEqual(['CASH', 'SHARE_CAPITAL']);
    expect(accounts.find((row) => row.code === 'CASH')!.type).toBe('asset');
    expect(accounts.find((row) => row.code === 'SHARE_CAPITAL')!.type).toBe('equity');
    const codeById = new Map(accounts.map((row) => [row.id, row.code]));

    const entries = await db.select().from(ledgerEntries);
    expect(entries).toHaveLength(2);
    expect(entries.every((row) => row.voucherId === created.voucherId)).toBe(true);
    const debit = entries.find((row) => row.direction === 'debit')!;
    const credit = entries.find((row) => row.direction === 'credit')!;
    expect(codeById.get(debit.accountId)).toBe('CASH');
    expect(codeById.get(credit.accountId)).toBe('SHARE_CAPITAL');
    expect(debit.paise).toBe(10000n);
    expect(credit.paise).toBe(10000n);
    expect(debit.paise).toBe(credit.paise);

    const recordLog = (await db.select().from(auditLogs)).find(
      (row) => row.action === 'share_holding.record' && row.entityId === created.id,
    )!;
    expect(recordLog.after).toMatchObject({ voucherId: created.voucherId });
  });

  it('fails closed on unverified rules and writes no holding, voucher, entry or audit', async () => {
    const actorId = await createActor(await createRole('collector', [VIEW, CREATE]), [
      maharashtra,
    ]);
    const member = await insertMember(maharashtra, 'MH-000001', 'Sunita Rao');

    await expect(
      recordShareHolding(
        { memberId: member.id, shares: 10, faceValuePaise: 1000n },
        actorId,
      ),
    ).rejects.toBeInstanceOf(RulesNotVerifiedError);

    expect(await db.select().from(shareHoldings)).toHaveLength(0);
    expect(await db.select().from(vouchers)).toHaveLength(0);
    expect(await db.select().from(ledgerEntries)).toHaveLength(0);
    expect(await db.select().from(auditLogs)).toHaveLength(0);
  });
});

describe('share certificates', () => {
  it('throws for an unknown member and leaves no row or audit behind', async () => {
    const actorId = await createWriter();
    await expect(
      issueShareCertificate({ memberId: randomUUID(), certificateNo: 'CERT-1', shares: 5 }, actorId),
    ).rejects.toThrow(/member/i);
    expect(await db.select().from(shareCertificates)).toHaveLength(0);
    expect(await db.select().from(auditLogs)).toHaveLength(0);
  });

  it('issues a certificate for a member and lists it with branch scoping', async () => {
    const actorId = await createWriter();
    const member = await insertMember(karnataka, 'KA-000001', 'Anita Rao');
    await verifyRules(karnataka);
    await recordShareHolding(
      { memberId: member.id, shares: 5, faceValuePaise: 10000n },
      actorId,
    );
    const created = await issueShareCertificate(
      { memberId: member.id, certificateNo: 'CERT-0001', shares: 5 },
      actorId,
    );
    expect(created).toMatchObject({
      memberId: member.id,
      branchId: karnataka,
      certificateNo: 'CERT-0001',
      shares: 5,
    });
    expect(created.issuedAt).toBeInstanceOf(Date);
    expect((await listShareCertificates(actorId)).map((row) => row.certificateNo)).toEqual([
      'CERT-0001',
    ]);
    const logs = await db.select().from(auditLogs);
    expect(logs).toHaveLength(3);
    const issueLog = logs.find(
      (row) => row.action === 'share_certificate.issue' && row.entityId === created.id,
    );
    expect(issueLog).toMatchObject({
      actorId,
      branchId: karnataka,
      action: 'share_certificate.issue',
      entityType: 'share_certificate',
      entityId: created.id,
    });
    await expect(
      issueShareCertificate(
        { memberId: member.id, certificateNo: 'CERT-0001', shares: 5 },
        actorId,
      ),
    ).rejects.toThrow(/certificate number/i);
    expect(await db.select().from(shareCertificates)).toHaveLength(1);
  });

  it('rejects a duplicate certificate number at the database level', async () => {
    const actorId = await createWriter();
    const member = await insertMember(karnataka, 'KA-000001', 'Anita Rao');
    await verifyRules(karnataka);
    await recordShareHolding(
      { memberId: member.id, shares: 5, faceValuePaise: 10000n },
      actorId,
    );
    await issueShareCertificate(
      { memberId: member.id, certificateNo: 'CERT-0001', shares: 5 },
      actorId,
    );

    const indexes = await db.execute(sql`
      SELECT indexname FROM pg_indexes
      WHERE schemaname = 'public'
        AND tablename = 'share_certificates'
        AND indexname = 'share_certificates_certificate_no_unique'
    `);
    expect(indexes.rows).toHaveLength(1);
    await expect(
      db.insert(shareCertificates).values({
        branchId: karnataka,
        memberId: member.id,
        certificateNo: 'CERT-0001',
        shares: 2,
      }),
    ).rejects.toThrow();
    expect(await db.select().from(shareCertificates)).toHaveLength(1);
  });

  it('rejects a certificate above the member share balance without writing', async () => {
    const actorId = await createWriter();
    const member = await insertMember(karnataka, 'KA-000001', 'Anita Rao');
    await verifyRules(karnataka);
    await recordShareHolding(
      { memberId: member.id, shares: 5, faceValuePaise: 10000n },
      actorId,
    );

    await expect(
      issueShareCertificate(
        { memberId: member.id, certificateNo: 'CERT-TOO-BIG', shares: 6 },
        actorId,
      ),
    ).rejects.toBeInstanceOf(InsufficientSharesError);
    expect(await db.select().from(shareCertificates)).toHaveLength(0);
  });
});

describe('share transfers', () => {
  it('records a transfer between two in-scope members in one audited transaction', async () => {
    const actorId = await createWriter();
    const from = await insertMember(karnataka, 'KA-000001', 'Anita Rao');
    const to = await insertMember(karnataka, 'KA-000002', 'Ramesh Kumar');
    await verifyRules(karnataka);
    await recordShareHolding(
      { memberId: from.id, shares: 10, faceValuePaise: 10000n },
      actorId,
    );

    const created = await recordShareTransfer(
      { fromMemberId: from.id, toMemberId: to.id, shares: 3, reason: 'Gift' },
      actorId,
    );
    expect(created).toMatchObject({
      branchId: karnataka,
      fromMemberId: from.id,
      toMemberId: to.id,
      shares: 3,
      reason: 'Gift',
    });
    expect((await listShareTransfers(actorId))[0]!.id).toBe(created.id);
    const logs = await db.select().from(auditLogs);
    expect(logs).toHaveLength(3);
    const transferLog = logs.find(
      (row) => row.action === 'share_transfer.record' && row.entityId === created.id,
    );
    expect(transferLog).toMatchObject({
      actorId,
      branchId: karnataka,
      action: 'share_transfer.record',
      entityType: 'share_transfer',
      entityId: created.id,
    });

    await expect(
      recordShareTransfer(
        { fromMemberId: from.id, toMemberId: from.id, shares: 1 },
        actorId,
      ),
    ).rejects.toThrow(/different members/i);
    expect(await db.select().from(shareTransfers)).toHaveLength(1);
  });

  it('is append-only: attempted update or delete cannot change any recorded row', async () => {
    const actorId = await createWriter();
    const from = await insertMember(karnataka, 'KA-000001', 'Anita Rao');
    const to = await insertMember(karnataka, 'KA-000002', 'Ramesh Kumar');
    await verifyRules(karnataka);
    await recordShareHolding(
      { memberId: from.id, shares: 3, faceValuePaise: 10000n },
      actorId,
    );
    const created = await recordShareTransfer(
      { fromMemberId: from.id, toMemberId: to.id, shares: 3, reason: 'Gift' },
      actorId,
    );

    // Direct database writes must fail too: the ledger is not mutable through
    // a back door even if a future caller bypasses the service layer.
    for (const table of [
      'minors',
      'share_holdings',
      'share_certificates',
      'share_transfers',
      'form15_records',
    ] as const) {
      await expectAppendOnlyRejection(`UPDATE ${table} SET created_at = now()`);
      await expectAppendOnlyRejection(`DELETE FROM ${table}`);
    }

    const rows = await db.select().from(shareTransfers);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: created.id,
      fromMemberId: from.id,
      toMemberId: to.id,
      shares: 3,
      reason: 'Gift',
    });
    expect(await db.select().from(auditLogs)).toHaveLength(3);
  });

  it('refuses a transfer above the transferor balance and allows the exact balance', async () => {
    const actorId = await createWriter();
    const from = await insertMember(karnataka, 'KA-000001', 'Anita Rao');
    const to = await insertMember(karnataka, 'KA-000002', 'Ramesh Kumar');
    await verifyRules(karnataka);
    await recordShareHolding(
      { memberId: from.id, shares: 10, faceValuePaise: 10000n },
      actorId,
    );
    const auditAfterHolding = await db.select().from(auditLogs);

    await expect(
      recordShareTransfer(
        { fromMemberId: from.id, toMemberId: to.id, shares: 11 },
        actorId,
      ),
    ).rejects.toBeInstanceOf(InsufficientSharesError);
    expect(await db.select().from(shareTransfers)).toHaveLength(0);
    expect(await db.select().from(auditLogs)).toHaveLength(auditAfterHolding.length);
    expect(await memberShareBalanceInTx(db, from.id)).toBe(10);

    const created = await recordShareTransfer(
      { fromMemberId: from.id, toMemberId: to.id, shares: 10 },
      actorId,
    );
    expect(created.shares).toBe(10);
    expect(await memberShareBalanceInTx(db, from.id)).toBe(0);
    expect(await memberShareBalanceInTx(db, to.id)).toBe(10);
  });
});

describe('Form 15G/H', () => {
  it('records both form types with optional paise and audits them', async () => {
    const actorId = await createWriter();
    const member = await insertMember(karnataka, 'KA-000001', 'Anita Rao');
    const g = await recordForm15(
      {
        memberId: member.id,
        financialYear: '2025-26',
        formType: '15G',
        declaredAmountPaise: '25000000',
      },
      actorId,
    );
    const h = await recordForm15(
      { memberId: member.id, financialYear: '2025-26', formType: '15H' },
      actorId,
    );
    expect(g).toMatchObject({
      memberId: member.id,
      branchId: karnataka,
      financialYear: '2025-26',
      formType: '15G',
      declaredAmountPaise: 25000000n,
    });
    expect(h.declaredAmountPaise).toBeNull();
    expect((await listForm15Records(actorId)).map((row) => row.formType)).toEqual(['15G', '15H']);
    const logs = await db.select().from(auditLogs);
    expect(logs).toHaveLength(2);
    expect(logs[0]).toMatchObject({
      actorId,
      branchId: karnataka,
      action: 'form15.record',
      entityType: 'form15',
      entityId: g.id,
    });
  });

  it('denies an unknown member and an actor without member.create', async () => {
    const actorId = await createWriter();
    const viewerId = await createActor(await createRole('viewer', [VIEW]), [karnataka]);
    const member = await insertMember(karnataka, 'KA-000001', 'Anita Rao');
    const input = { memberId: member.id, financialYear: '2025-26', formType: '15G' as const };
    await expect(recordForm15({ ...input, memberId: randomUUID() }, actorId)).rejects.toThrow(/member/i);
    await expect(recordForm15(input, viewerId)).rejects.toBeInstanceOf(ForbiddenError);
    expect(await db.select().from(form15Records)).toHaveLength(0);
  });
});

describe('list authorization', () => {
  it('denies guests and unknown actors, and returns nothing for an empty branch scope', async () => {
    const guestId = await createActor(await createRole('guest', []), [karnataka]);
    const unassignedId = await createActor(await createRole('viewer', [VIEW]), []);
    for (const list of [
      listMinors,
      listShareHoldings,
      listShareCertificates,
      listShareTransfers,
      listForm15Records,
    ]) {
      await expect(list(guestId)).rejects.toBeInstanceOf(ForbiddenError);
      await expect(list(randomUUID())).rejects.toBeInstanceOf(ForbiddenError);
      expect(await list(unassignedId)).toEqual([]);
    }
    expect(await db.select().from(auditLogs)).toHaveLength(0);
  });
});
