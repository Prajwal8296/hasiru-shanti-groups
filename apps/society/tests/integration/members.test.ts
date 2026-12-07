import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  auditLogs,
  branches,
  db,
  groups,
  members,
  permissions,
  rolePermissions,
  roles,
  society,
  userBranches,
  users,
} from '../../src/db';
import { decryptPiiWithAudit } from '../../src/lib/audit';
import {
  createMember,
  getMember,
  listMemberOptions,
  listMembers,
  memberSchema,
  updateMember,
  type CreateMemberInput,
} from '../../src/lib/members/service';
import { ForbiddenError, invalidatePermissionCache } from '../../src/lib/rbac/guards';
import { PERMISSIONS } from '../../src/lib/rbac/permissions';
import { createTestDb } from '../helpers/db';

let closeDb: () => Promise<void>;
let karnataka: string;
let maharashtra: string;
let groupId: string;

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

/** Direct insert keeps the search and cross-branch tests independent of createMember. */
async function insertMember(
  branchId: string,
  memberNo: string,
  values: Partial<typeof members.$inferInsert> = {},
) {
  const [member] = await db
    .insert(members)
    .values({
      branchId,
      memberNo,
      name: 'Test Member',
      enrollDate: '2026-01-15',
      mobile: '9876543210',
      ...values,
    })
    .returning();
  return member!;
}

const memberInput: CreateMemberInput = {
  branchId: '', // filled in before each test
  name: 'Anita Rao',
  guardianName: 'Lakshmi Rao',
  seniorCitizen: false,
  enrollDate: '2026-01-15',
  aadhaarOrGst: '123456789012',
  pan: 'ABCDE1234F',
  kycStatus: 'pending',
  mobile: '9876543210',
  status: 'active',
};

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
  const [group] = await db
    .insert(groups)
    .values({ branchId: karnataka, name: 'Group KA' })
    .returning();
  groupId = group!.id;
});

afterEach(async () => {
  invalidatePermissionCache();
  await closeDb();
});

describe('member schema', () => {
  it('accepts a complete record and rejects an invalid PAN', () => {
    const valid = { ...memberInput, memberNo: 'KA-000001', branchId: karnataka, groupId };
    expect(memberSchema.safeParse(valid).success).toBe(true);
    expect(memberSchema.safeParse({ ...valid, pan: 'bad-pan' }).success).toBe(false);
    expect(memberSchema.safeParse({ ...valid, kycStatus: 'unknown' }).success).toBe(false);
    expect(memberSchema.safeParse({ ...valid, seniorCitizen: 'yes' }).success).toBe(false);
  });
});

describe('getMember', () => {
  it('throws for a member in a branch outside the actor scope', async () => {
    const roleId = await createRole('viewer', [PERMISSIONS.MEMBER_VIEW]);
    const actorId = await createActor(roleId, [karnataka]);
    const outside = await insertMember(maharashtra, 'MH-000001', { name: 'Outside Member' });
    const inside = await insertMember(karnataka, 'KA-000001', { name: 'Inside Member' });

    await expect(getMember(outside.id, actorId)).rejects.toBeInstanceOf(ForbiddenError);
    expect((await getMember(inside.id, actorId)).name).toBe('Inside Member');
    expect(await db.select().from(auditLogs)).toHaveLength(0);
  });

  it('denies an actor without member.view and an unknown or inactive actor', async () => {
    const guestId = await createActor(await createRole('guest', []), [karnataka]);
    const member = await insertMember(karnataka, 'KA-000001');
    await expect(getMember(member.id, guestId)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(getMember(member.id, randomUUID())).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe('createMember', () => {
  it('generates a branch-scoped member number and encrypts KYC at rest', async () => {
    const roleId = await createRole('collector', [
      PERMISSIONS.MEMBER_VIEW,
      PERMISSIONS.MEMBER_CREATE,
    ]);
    const actorId = await createActor(roleId, [karnataka]);
    await insertMember(karnataka, 'KA-000001');

    const created = await createMember(
      { ...memberInput, branchId: karnataka, groupId },
      actorId,
    );
    expect(created.memberNo).toBe('KA-000002');

    const [raw] = await db.select().from(members).where(eq(members.id, created.id));
    expect(raw!.aadhaarOrGst).not.toBe(memberInput.aadhaarOrGst);
    expect(raw!.pan).not.toBe(memberInput.pan);
    const logs = await db.select().from(auditLogs);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      actorId,
      branchId: karnataka,
      action: 'member.create',
      entityType: 'member',
      entityId: created.id,
    });
    expect(JSON.stringify(logs)).not.toContain(memberInput.pan);
  });

  it('rejects an out-of-scope branch, a missing branch and an invalid PAN without writes', async () => {
    const roleId = await createRole('collector', [
      PERMISSIONS.MEMBER_VIEW,
      PERMISSIONS.MEMBER_CREATE,
    ]);
    const actorId = await createActor(roleId, [karnataka]);

    await expect(
      createMember({ ...memberInput, branchId: maharashtra }, actorId),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      createMember({ ...memberInput, branchId: randomUUID() }, actorId),
    ).rejects.toThrow(/branch/i);
    await expect(
      createMember({ ...memberInput, branchId: karnataka, pan: 'not-a-pan' }, actorId),
    ).rejects.toThrow(/PAN/i);
    expect(await db.select().from(members)).toHaveLength(0);
    expect(await db.select().from(auditLogs)).toHaveLength(0);
  });

  it('denies an actor without member.create', async () => {
    const viewer = await createActor(await createRole('viewer', [PERMISSIONS.MEMBER_VIEW]), [
      karnataka,
    ]);
    await expect(createMember({ ...memberInput, branchId: karnataka }, viewer)).rejects
      .toBeInstanceOf(ForbiddenError);
  });
});

describe('updateMember', () => {
  it('appends an audit row with before and after values', async () => {
    const roleId = await createRole('manager', [
      PERMISSIONS.MEMBER_VIEW,
      PERMISSIONS.MEMBER_CREATE,
      PERMISSIONS.MEMBER_EDIT,
    ]);
    const actorId = await createActor(roleId, [karnataka]);
    const created = await createMember({ ...memberInput, branchId: karnataka }, actorId);

    const updated = await updateMember(
      created.id,
      { name: 'Anita Rao-Sharma', kycStatus: 'verified', mobile: '9123456789' },
      actorId,
    );
    expect(updated).toMatchObject({
      name: 'Anita Rao-Sharma',
      kycStatus: 'verified',
      mobile: '9123456789',
    });

    const logs = await db.select().from(auditLogs);
    expect(logs).toHaveLength(2);
    expect(logs[1]).toMatchObject({
      actorId,
      branchId: karnataka,
      action: 'member.update',
      entityType: 'member',
      entityId: created.id,
    });
    expect(logs[1]!.before).toMatchObject({ name: 'Anita Rao', kycStatus: 'pending' });
    expect(logs[1]!.after).toMatchObject({
      name: 'Anita Rao-Sharma',
      kycStatus: 'verified',
    });
    expect(JSON.stringify(logs[1])).not.toContain(memberInput.pan);
  });

  it('refuses to edit or move a member outside the actor scope', async () => {
    const roleId = await createRole('manager', [
      PERMISSIONS.MEMBER_VIEW,
      PERMISSIONS.MEMBER_CREATE,
      PERMISSIONS.MEMBER_EDIT,
    ]);
    const actorId = await createActor(roleId, [karnataka]);
    const inside = await insertMember(karnataka, 'KA-000001', { name: 'Inside' });
    const outside = await insertMember(maharashtra, 'MH-000001', { name: 'Outside' });

    await expect(updateMember(outside.id, { name: 'Changed' }, actorId)).rejects
      .toBeInstanceOf(ForbiddenError);
    await expect(updateMember(inside.id, { branchId: maharashtra }, actorId)).rejects
      .toBeInstanceOf(ForbiddenError);
    expect((await db.select().from(members).where(eq(members.id, inside.id)))[0]!.branchId)
      .toBe(karnataka);
    expect(await db.select().from(auditLogs)).toHaveLength(0);
  });
});

describe('listMembers', () => {
  it('filters by name and member number, and applies the branch scope', async () => {
    const roleId = await createRole('manager', [
      PERMISSIONS.MEMBER_VIEW,
      PERMISSIONS.MEMBER_CREATE,
    ]);
    const actorId = await createActor(roleId, [karnataka]);
    const adminId = await createActor(await createRole('admin', [PERMISSIONS.MEMBER_VIEW]), []);
    await insertMember(karnataka, 'KA-000001', { name: 'Anita Rao' });
    await insertMember(karnataka, 'KA-000002', { name: 'Ramesh Kumar' });
    await insertMember(maharashtra, 'MH-000001', { name: 'Sunita Rao' });

    const byName = await listMembers({ search: 'anita', page: 1 }, actorId);
    expect(byName.total).toBe(1);
    expect(byName.rows.map((row) => row.name)).toEqual(['Anita Rao']);

    const byNumber = await listMembers({ search: '000002', page: 1 }, actorId);
    expect(byNumber.rows.map((row) => row.memberNo)).toEqual(['KA-000002']);

    const scoped = await listMembers({ page: 1 }, actorId);
    expect(scoped.total).toBe(2);
    expect(scoped.rows.every((row) => row.branchId === karnataka)).toBe(true);

    const filtered = await listMembers({ branchId: maharashtra, page: 1 }, adminId);
    expect(filtered.rows.map((row) => row.name)).toEqual(['Sunita Rao']);
    await expect(listMembers({ branchId: maharashtra, page: 1 }, actorId)).rejects
      .toBeInstanceOf(ForbiddenError);
  });

  it('paginates in pages of thirty and denies an actor without member.view', async () => {
    const viewerId = await createActor(await createRole('viewer', [PERMISSIONS.MEMBER_VIEW]), [
      karnataka,
    ]);
    for (let index = 1; index <= 31; index += 1) {
      await insertMember(karnataka, `KA-${String(index).padStart(6, '0')}`);
    }
    const first = await listMembers({ page: 1 }, viewerId);
    expect(first.total).toBe(31);
    expect(first.rows).toHaveLength(30);
    expect((await listMembers({ page: 2 }, viewerId)).rows).toHaveLength(1);

    const guestId = await createActor(await createRole('guest', []), [karnataka]);
    await expect(listMembers({ page: 1 }, guestId)).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe('listMemberOptions', () => {
  it('returns every member in scope for a picker, not just the first page', async () => {
    const viewerId = await createActor(await createRole('picker', [PERMISSIONS.MEMBER_VIEW]), [
      karnataka,
    ]);
    for (let index = 1; index <= 35; index += 1) {
      await insertMember(karnataka, `KA-${String(index).padStart(6, '0')}`);
    }
    await insertMember(maharashtra, 'MH-000001');

    const options = await listMemberOptions(viewerId);

    expect(options).toHaveLength(35);
    expect(options[0]).toEqual({ id: expect.any(String), memberNo: 'KA-000001', name: 'Test Member' });
    expect(options.at(-1)?.memberNo).toBe('KA-000035');
    expect(options.every((option) => option.memberNo.startsWith('KA-'))).toBe(true);

    const guestId = await createActor(await createRole('guest', []), [karnataka]);
    await expect(listMemberOptions(guestId)).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe('KYC reads', () => {
  it('returns ciphertext from getMember and logs every audited decryption', async () => {
    const roleId = await createRole('viewer', [PERMISSIONS.MEMBER_VIEW]);
    const actorId = await createActor(roleId, [karnataka]);
    const created = await insertMember(karnataka, 'KA-000001', {
      aadhaarOrGst: '123456789012',
      pan: 'ABCDE1234F',
    });
    const loaded = await getMember(created.id, actorId);
    expect(loaded.pan).not.toBe('ABCDE1234F');

    const pan = await decryptPiiWithAudit({
      value: loaded.pan!,
      actorId,
      branchId: loaded.branchId,
      entityType: 'member',
      entityId: loaded.id,
      field: 'pan',
    });
    expect(pan).toBe('ABCDE1234F');
    const logs = await db.select().from(auditLogs);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      actorId,
      branchId: karnataka,
      action: 'pii.decrypt',
      entityType: 'member',
      entityId: created.id,
      after: { field: 'pan' },
    });
    expect(JSON.stringify(logs[0])).not.toContain('ABCDE1234F');
  });
});
