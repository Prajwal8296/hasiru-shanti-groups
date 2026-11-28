import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  auditLogs,
  branches,
  collectionCenters,
  db,
  groups,
  permissions,
  rolePermissions,
  roles,
  society,
  userBranches,
  users,
} from '../../src/db';
import {
  branchSchema,
  collectionCenterSchema,
  createBranch,
  createCollectionCenter,
  createGroup,
  groupSchema,
  listBranches,
  listCollectionCenters,
  listGroups,
  updateBranch,
} from '../../src/lib/branches/service';
import { ForbiddenError, invalidatePermissionCache } from '../../src/lib/rbac/guards';
import { PERMISSIONS } from '../../src/lib/rbac/permissions';
import { createTestDb } from '../helpers/db';

let closeDb: () => Promise<void>;
let societyId: string;

/** Roles get explicit grants so the bootstrap fallback cannot grant manage. */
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

async function createActor(roleId: string): Promise<string> {
  const [actor] = await db
    .insert(users)
    .values({
      email: `${randomUUID()}@example.test`,
      passwordHash: 'not-used-in-this-suite',
      name: 'Test Actor',
      roleId,
    })
    .returning();
  return actor!.id;
}

/** Insert a branch directly so the list tests do not depend on createBranch. */
async function insertBranch(code: string): Promise<string> {
  const [branch] = await db
    .insert(branches)
    .values({ societyId, code, name: `Branch ${code}` })
    .returning();
  return branch!.id;
}

async function assignBranch(userId: string, branchId: string): Promise<void> {
  await db.insert(userBranches).values({ userId, branchId }).onConflictDoNothing();
}

beforeEach(async () => {
  const test = await createTestDb();
  closeDb = test.close;
  invalidatePermissionCache();
  const [tenant] = await db.insert(society).values({ name: 'Test Society' }).returning();
  societyId = tenant!.id;
});

afterEach(async () => {
  invalidatePermissionCache();
  await closeDb();
});

describe('branch, group and collection-centre schemas', () => {
  it('rejects blank branch codes and names but accepts normal input', () => {
    expect(branchSchema.safeParse({ code: 'KA', name: 'Karnataka' }).success).toBe(true);
    expect(branchSchema.safeParse({ code: ' ', name: 'Karnataka' }).success).toBe(false);
    expect(branchSchema.safeParse({ code: 'KA', name: '' }).success).toBe(false);
  });

  it('requires a branch and a name for groups and collection centres', () => {
    const branchId = randomUUID();
    expect(groupSchema.safeParse({ branchId, name: 'Group A' }).success).toBe(true);
    expect(collectionCenterSchema.safeParse({ branchId, name: 'Centre A' }).success).toBe(true);
    expect(groupSchema.safeParse({ name: 'Group A' }).success).toBe(false);
    expect(collectionCenterSchema.safeParse({ branchId, name: '' }).success).toBe(false);
  });
});

describe('createBranch', () => {
  it('rejects a duplicate branch code without inserting a branch or audit row', async () => {
    const roleId = await createRole('admin', [PERMISSIONS.BRANCH_VIEW, PERMISSIONS.BRANCH_MANAGE]);
    const actorId = await createActor(roleId);

    const created = await createBranch({ code: 'KA', name: 'Karnataka' }, actorId);
    expect(created.code).toBe('KA');

    await expect(createBranch({ code: 'KA', name: 'Duplicate' }, actorId)).rejects.toThrow(
      /code/i,
    );
    expect(await db.select().from(branches)).toHaveLength(1);
    expect(await db.select().from(auditLogs)).toHaveLength(1);
  });

  it('throws for a non-admin actor and writes nothing', async () => {
    const roleId = await createRole('viewer', [PERMISSIONS.BRANCH_VIEW]);
    const actorId = await createActor(roleId);

    await expect(createBranch({ code: 'KA', name: 'Karnataka' }, actorId)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect(await db.select().from(branches)).toHaveLength(0);
    expect(await db.select().from(auditLogs)).toHaveLength(0);
  });

  it('audits the actor and the new branch in one write', async () => {
    const roleId = await createRole('admin', [PERMISSIONS.BRANCH_MANAGE]);
    const actorId = await createActor(roleId);

    const branch = await createBranch({ code: 'KA', name: 'Karnataka' }, actorId);
    const logs = await db.select().from(auditLogs);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      actorId,
      branchId: branch.id,
      action: 'branch.create',
      entityType: 'branch',
      entityId: branch.id,
    });
    expect(logs[0]!.after).toMatchObject({ code: 'KA', name: 'Karnataka' });
  });
});

describe('branch-scoped lists', () => {
  it('lists only the branches assigned to a scoped user, while an admin sees all', async () => {
    const managerRole = await createRole('manager', [PERMISSIONS.BRANCH_VIEW]);
    const managerId = await createActor(managerRole);
    const adminRole = await createRole('admin', [PERMISSIONS.BRANCH_VIEW]);
    const adminId = await createActor(adminRole);

    const karnataka = await insertBranch('KA');
    await insertBranch('MH');
    await assignBranch(managerId, karnataka);

    expect((await listBranches(managerId)).map((row) => row.code)).toEqual(['KA']);
    expect((await listBranches(adminId)).map((row) => row.code)).toEqual(['KA', 'MH']);
  });

  it('returns an empty list for a user with no branch assignments', async () => {
    const roleId = await createRole('viewer', [PERMISSIONS.BRANCH_VIEW]);
    const actorId = await createActor(roleId);
    await insertBranch('KA');

    expect(await listBranches(actorId)).toEqual([]);
  });

  it('denies an actor without branch.view a list', async () => {
    const roleId = await createRole('guest', []);
    const actorId = await createActor(roleId);

    await expect(listBranches(actorId)).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe('updateBranch', () => {
  it('appends an audit row with before and after values', async () => {
    const roleId = await createRole('admin', [PERMISSIONS.BRANCH_MANAGE]);
    const actorId = await createActor(roleId);
    const branch = await createBranch({ code: 'KA', name: 'Karnataka' }, actorId);

    const updated = await updateBranch(branch.id, { name: 'Karnataka State' }, actorId);
    expect(updated.name).toBe('Karnataka State');

    const logs = await db.select().from(auditLogs);
    expect(logs).toHaveLength(2);
    expect(logs[1]).toMatchObject({
      actorId,
      branchId: branch.id,
      action: 'branch.update',
      entityType: 'branch',
      entityId: branch.id,
    });
    expect(logs[1]!.before).toMatchObject({ name: 'Karnataka' });
    expect(logs[1]!.after).toMatchObject({ name: 'Karnataka State' });
  });

  it('refuses to update a branch outside the actor scope', async () => {
    const roleId = await createRole('manager', [PERMISSIONS.BRANCH_MANAGE]);
    const actorId = await createActor(roleId);
    const allowed = await insertBranch('KA');
    const denied = await insertBranch('MH');
    await assignBranch(actorId, allowed);

    await expect(updateBranch(denied, { name: 'Changed' }, actorId)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    const rows = await db.select().from(branches).where(eq(branches.id, denied));
    expect(rows[0]!.name).toBe('Branch MH');
    expect(await db.select().from(auditLogs)).toHaveLength(0);
  });
});

describe('collection centres and groups', () => {
  it('lists only rows from the branches assigned to the actor', async () => {
    const roleId = await createRole('viewer', [PERMISSIONS.BRANCH_VIEW]);
    const actorId = await createActor(roleId);
    const adminRole = await createRole('admin', [PERMISSIONS.BRANCH_VIEW]);
    const adminId = await createActor(adminRole);

    const karnataka = await insertBranch('KA');
    const maharashtra = await insertBranch('MH');
    await assignBranch(actorId, karnataka);
    await db.insert(groups).values([
      { branchId: karnataka, name: 'Group KA' },
      { branchId: maharashtra, name: 'Group MH' },
    ]);
    await db.insert(collectionCenters).values([
      { branchId: karnataka, name: 'Centre KA' },
      { branchId: maharashtra, name: 'Centre MH' },
    ]);

    expect((await listGroups(actorId)).map((row) => row.name)).toEqual(['Group KA']);
    expect((await listCollectionCenters(actorId)).map((row) => row.name)).toEqual(['Centre KA']);
    expect(await listGroups(adminId)).toHaveLength(2);
    expect(await listCollectionCenters(adminId)).toHaveLength(2);
  });

  it('audits creations and refuses a branch outside the actor scope', async () => {
    const roleId = await createRole('manager', [PERMISSIONS.BRANCH_MANAGE]);
    const actorId = await createActor(roleId);
    const allowed = await insertBranch('KA');
    const denied = await insertBranch('MH');
    await assignBranch(actorId, allowed);

    const group = await createGroup({ branchId: allowed, name: 'Group KA' }, actorId);
    const centre = await createCollectionCenter(
      { branchId: allowed, code: 'C1', name: 'Centre KA' },
      actorId,
    );
    expect(group.branchId).toBe(allowed);
    expect(centre.code).toBe('C1');

    await expect(
      createGroup({ branchId: denied, name: 'Group MH' }, actorId),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      createCollectionCenter({ branchId: denied, name: 'Centre MH' }, actorId),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(await db.select().from(groups)).toHaveLength(1);
    expect(await db.select().from(collectionCenters)).toHaveLength(1);

    const logs = await db.select().from(auditLogs);
    expect(logs.map((row) => row.action).sort()).toEqual(['collectionCenter.create', 'group.create']);
    expect(logs.every((row) => row.actorId === actorId && row.branchId === allowed)).toBe(true);
  });
});
