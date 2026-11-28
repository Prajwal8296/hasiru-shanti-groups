import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  auditLogs,
  branches,
  db,
  permissions,
  rolePermissions,
  roles,
  society,
  userBranches,
  users,
  type User,
} from '../../src/db';
import { verifyPassword } from '../../src/lib/auth/password';
import {
  assertBranchAccess,
  cachedBranches,
  ForbiddenError,
  hasPermission,
  invalidatePermissionCache,
  refreshAccess,
} from '../../src/lib/rbac/guards';
import { PERMISSIONS } from '../../src/lib/rbac/permissions';
import {
  assignRole,
  createUser,
  listUsers,
  setRolePermissions,
  setUserBranches,
} from '../../src/lib/users/service';
import { createTestDb } from '../helpers/db';

let closeDb: () => Promise<void>;
let karnataka: string;
let maharashtra: string;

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

async function loadUser(id: string): Promise<User> {
  const [user] = await db.select().from(users).where(eq(users.id, id)).limit(1);
  return user!;
}

async function branchLinks(userId: string): Promise<string[]> {
  const links = await db
    .select({ branchId: userBranches.branchId })
    .from(userBranches)
    .where(eq(userBranches.userId, userId));
  return links.map((link) => link.branchId).sort();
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

describe('createUser', () => {
  it('rejects a branch the actor cannot access and writes nothing', async () => {
    const roleId = await createRole('manager', [PERMISSIONS.USER_MANAGE]);
    const actorId = await createActor(roleId, [karnataka]);

    await expect(
      createUser(
        {
          email: 'new@example.test',
          password: 'Passw0rd!',
          roleId,
          branchIds: [maharashtra],
        },
        actorId,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);

    expect(await db.select().from(users)).toHaveLength(1);
    expect(await db.select().from(auditLogs)).toHaveLength(0);
  });

  it('hashes the password, links the branches and audits the new user', async () => {
    const roleId = await createRole('admin', [PERMISSIONS.USER_MANAGE]);
    const actorId = await createActor(roleId, [karnataka]);
    const viewerRole = await createRole('viewer', [PERMISSIONS.MEMBER_VIEW]);

    const created = await createUser(
      {
        email: 'new@example.test',
        password: 'Passw0rd!',
        roleId: viewerRole,
        branchIds: [karnataka, maharashtra],
      },
      actorId,
    );

    expect(created.email).toBe('new@example.test');
    expect(created.passwordHash).not.toBe('Passw0rd!');
    expect(await verifyPassword(created.passwordHash, 'Passw0rd!')).toBe(true);
    expect(await branchLinks(created.id)).toEqual([karnataka, maharashtra].sort());

    const logs = await db.select().from(auditLogs);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      actorId,
      branchId: karnataka,
      action: 'user.create',
      entityType: 'user',
      entityId: created.id,
    });
    expect(logs[0]!.after).toMatchObject({ email: 'new@example.test', roleId: viewerRole });
  });

  it('denies an actor without user.manage', async () => {
    const roleId = await createRole('viewer', [PERMISSIONS.MEMBER_VIEW]);
    const actorId = await createActor(roleId, [karnataka]);

    await expect(
      createUser(
        { email: 'new@example.test', password: 'Passw0rd!', roleId, branchIds: [karnataka] },
        actorId,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe('listUsers', () => {
  it('returns all users for an admin but only branch-mates for a scoped actor', async () => {
    const adminRole = await createRole('admin', [PERMISSIONS.USER_MANAGE]);
    const adminId = await createActor(adminRole);
    const managerRole = await createRole('manager', [PERMISSIONS.USER_MANAGE]);
    const managerId = await createActor(managerRole, [karnataka]);
    const viewerRole = await createRole('viewer', []);
    const kaUser = await createUser(
      { email: 'ka@example.test', password: 'Passw0rd!', roleId: viewerRole, branchIds: [karnataka] },
      adminId,
    );
    const mhUser = await createUser(
      {
        email: 'mh@example.test',
        password: 'Passw0rd!',
        roleId: viewerRole,
        branchIds: [maharashtra],
      },
      adminId,
    );

    const adminList = await listUsers(adminId);
    expect(adminList.map((row) => row.email)).toEqual(
      expect.arrayContaining(['ka@example.test', 'mh@example.test']),
    );
    const adminEntry = adminList.find((row) => row.id === kaUser.id);
    expect(adminEntry).toMatchObject({ roleName: 'viewer', branchIds: [karnataka] });

    const managerList = await listUsers(managerId);
    expect(managerList.map((row) => row.email)).toContain('ka@example.test');
    expect(managerList.map((row) => row.email)).not.toContain('mh@example.test');
    expect(managerList.every((row) => row.branchIds.every((id) => id === karnataka))).toBe(true);
    expect(mhUser.id).toBeTruthy();
  });

  it('returns nothing for a scoped actor with no branches and denies an unauthorized actor', async () => {
    const adminRole = await createRole('admin', [PERMISSIONS.USER_MANAGE]);
    const adminId = await createActor(adminRole);
    const managerRole = await createRole('manager', [PERMISSIONS.USER_MANAGE]);
    const unassigned = await createActor(managerRole);
    const viewerRole = await createRole('viewer', []);
    await createUser(
      { email: 'ka@example.test', password: 'Passw0rd!', roleId: viewerRole, branchIds: [karnataka] },
      adminId,
    );
    expect(await listUsers(unassigned)).toEqual([]);

    const guestId = await createActor(await createRole('guest', []), [karnataka]);
    await expect(listUsers(guestId)).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe('assignRole', () => {
  it('changes the role and makes its grants visible to hasPermission immediately', async () => {
    const adminRole = await createRole('admin', [PERMISSIONS.USER_MANAGE]);
    const actorId = await createActor(adminRole, [karnataka]);
    const viewerRole = await createRole('viewer', [PERMISSIONS.MEMBER_VIEW]);
    const managerRole = await createRole('manager', [
      PERMISSIONS.MEMBER_VIEW,
      PERMISSIONS.MEMBER_CREATE,
    ]);
    const targetId = await createActor(viewerRole, [karnataka]);
    const target = await loadUser(targetId);
    expect(hasPermission(target, PERMISSIONS.MEMBER_CREATE)).toBe(false);

    await assignRole(targetId, managerRole, actorId);

    // The role id is part of the User object, so a post-change check must use
    // the reloaded row; the cache itself is already warm from the service.
    const reassigned = await loadUser(targetId);
    expect(reassigned.roleId).toBe(managerRole);
    expect(hasPermission(reassigned, PERMISSIONS.MEMBER_CREATE)).toBe(true);
    expect(hasPermission(reassigned, PERMISSIONS.USER_MANAGE)).toBe(false);
    const logs = await db.select().from(auditLogs);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      actorId,
      branchId: karnataka,
      action: 'user.role.assign',
      entityType: 'user',
      entityId: targetId,
    });
    expect(logs[0]!.before).toMatchObject({ roleId: viewerRole });
    expect(logs[0]!.after).toMatchObject({ roleId: managerRole });
  });

  it('primes the new role after a self role change and drops the old role grants', async () => {
    const adminRole = await createRole('admin', [
      PERMISSIONS.USER_MANAGE,
      PERMISSIONS.MEMBER_CREATE,
    ]);
    const viewerRole = await createRole('viewer', [PERMISSIONS.MEMBER_VIEW]);
    const actorId = await createActor(adminRole, [karnataka]);
    const retained = await loadUser(actorId);
    await refreshAccess(retained);
    expect(hasPermission(retained, PERMISSIONS.MEMBER_CREATE)).toBe(true);
    expect(hasPermission(retained, PERMISSIONS.MEMBER_VIEW)).toBe(false);

    await assignRole(actorId, viewerRole, actorId);

    // The retained object still carries the old roleId, which is no longer
    // held by any active user and therefore must no longer be warm.
    expect(hasPermission(retained, PERMISSIONS.MEMBER_CREATE)).toBe(false);
    expect(hasPermission(retained, PERMISSIONS.USER_MANAGE)).toBe(false);
    // The new role must be primed for a freshly loaded row in the same request.
    const updated = await loadUser(actorId);
    expect(updated.roleId).toBe(viewerRole);
    expect(hasPermission(updated, PERMISSIONS.MEMBER_VIEW)).toBe(true);
    expect(hasPermission(updated, PERMISSIONS.MEMBER_CREATE)).toBe(false);
  });

  it('rejects a target outside the actor branches and an unknown role', async () => {
    const managerRole = await createRole('manager', [PERMISSIONS.USER_MANAGE]);
    const actorId = await createActor(managerRole, [karnataka]);
    const targetId = await createActor(managerRole, [maharashtra]);

    await expect(assignRole(targetId, managerRole, actorId)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(assignRole(actorId, randomUUID(), actorId)).rejects.toThrow(/role/i);
    expect((await loadUser(actorId)).roleId).toBe(managerRole);
    expect(await db.select().from(auditLogs)).toHaveLength(0);
  });
});

describe('setUserBranches', () => {
  it('replaces assignments, refreshes the target scope and audits before/after', async () => {
    const adminRole = await createRole('admin', [PERMISSIONS.USER_MANAGE]);
    const actorId = await createActor(adminRole, [karnataka, maharashtra]);
    const viewerRole = await createRole('viewer', [PERMISSIONS.MEMBER_VIEW]);
    const targetId = await createActor(viewerRole, [karnataka]);

    await setUserBranches(targetId, [maharashtra], actorId);

    const target = await loadUser(targetId);
    expect(await branchLinks(targetId)).toEqual([maharashtra]);
    expect(cachedBranches(target)).toEqual([maharashtra]);
    expect(() => assertBranchAccess(target, karnataka)).toThrow(ForbiddenError);
    expect(() => assertBranchAccess(target, maharashtra)).not.toThrow();

    const logs = await db.select().from(auditLogs);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      actorId,
      branchId: maharashtra,
      action: 'user.branches.set',
      entityType: 'user',
      entityId: targetId,
    });
    expect(logs[0]!.before).toMatchObject({ branchIds: [karnataka] });
    expect(logs[0]!.after).toMatchObject({ branchIds: [maharashtra] });
  });

  it('rejects branches the actor cannot access', async () => {
    const managerRole = await createRole('manager', [PERMISSIONS.USER_MANAGE]);
    const actorId = await createActor(managerRole, [karnataka]);
    const targetId = await createActor(managerRole, [karnataka]);

    await expect(setUserBranches(targetId, [maharashtra], actorId)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect(await branchLinks(targetId)).toEqual([karnataka]);
    expect(await db.select().from(auditLogs)).toHaveLength(0);
  });
});

describe('setRolePermissions', () => {
  it('updates the matrix immediately for hasPermission and audits the change', async () => {
    const adminRole = await createRole('admin', [PERMISSIONS.USER_MANAGE]);
    const actorId = await createActor(adminRole, [karnataka]);
    const viewerRole = await createRole('viewer', [PERMISSIONS.MEMBER_VIEW]);
    const targetId = await createActor(viewerRole, [karnataka]);
    const target = await loadUser(targetId);
    expect(hasPermission(target, PERMISSIONS.MEMBER_CREATE)).toBe(false);

    await setRolePermissions(
      viewerRole,
      [PERMISSIONS.MEMBER_VIEW, PERMISSIONS.MEMBER_CREATE],
      actorId,
    );

    expect(hasPermission(target, PERMISSIONS.MEMBER_CREATE)).toBe(true);
    expect(hasPermission(target, PERMISSIONS.AUDIT_VIEW)).toBe(false);
    const grants = await db
      .select({ key: permissions.key })
      .from(rolePermissions)
      .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
      .where(and(eq(rolePermissions.roleId, viewerRole)));
    expect(grants.map((row) => row.key).sort()).toEqual(
      [PERMISSIONS.MEMBER_VIEW, PERMISSIONS.MEMBER_CREATE].sort(),
    );

    const logs = await db.select().from(auditLogs);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      actorId,
      branchId: karnataka,
      action: 'role.permissions.set',
      entityType: 'role',
      entityId: viewerRole,
    });
    expect(logs[0]!.before).toMatchObject({ permissions: [PERMISSIONS.MEMBER_VIEW] });
  });

  it('revokes every grant for an empty matrix and rejects unknown keys', async () => {
    const adminRole = await createRole('admin', [PERMISSIONS.USER_MANAGE]);
    const actorId = await createActor(adminRole, [karnataka]);
    const viewerRole = await createRole('viewer', [PERMISSIONS.MEMBER_VIEW]);
    const targetId = await createActor(viewerRole, [karnataka]);
    const target = await loadUser(targetId);

    await setRolePermissions(viewerRole, [], actorId);
    expect(hasPermission(target, PERMISSIONS.MEMBER_VIEW)).toBe(false);

    await expect(
      setRolePermissions(viewerRole, ['not.a.permission'], actorId),
    ).rejects.toThrow(/permission/i);
  });

  it('denies an actor without user.manage', async () => {
    const guestId = await createActor(await createRole('guest', []), [karnataka]);
    const viewerRole = await createRole('viewer', [PERMISSIONS.MEMBER_VIEW]);

    await expect(setRolePermissions(viewerRole, [PERMISSIONS.MEMBER_VIEW], guestId)).rejects
      .toBeInstanceOf(ForbiddenError);
    expect(await db.select().from(auditLogs)).toHaveLength(0);
  });
});
