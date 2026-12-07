import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { currentUser } = vi.hoisted(() => ({
  currentUser: { value: undefined as import('../../src/db').User | undefined },
}));

// assertPermission obtains the actor from requireUser(); the cookie/session
// plumbing is covered by auth.test.ts, so this suite controls the identity.
vi.mock('../../src/lib/auth/require-user', () => ({
  requireUser: async () => {
    if (!currentUser.value) {
      throw new Error('not signed in');
    }
    return currentUser.value;
  },
}));

import {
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
import {
  assertBranchAccess,
  assertPermission,
  ForbiddenError,
  hasPermission,
  invalidatePermissionCache,
  refreshAccess,
  scopedBranches,
} from '../../src/lib/rbac/guards';
import {
  ALL_PERMISSIONS,
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSIONS,
} from '../../src/lib/rbac/permissions';
import { assertTxAccess } from '../../src/lib/rbac/tx-access';
import { createTestDb } from '../helpers/db';

let closeDb: () => Promise<void>;

async function createUserWithRole(roleName: string): Promise<{ roleId: string; user: User }> {
  const [role] = await db.insert(roles).values({ name: roleName }).returning();
  const [user] = await db
    .insert(users)
    .values({
      email: `${roleName}-${randomUUID()}@example.test`,
      passwordHash: 'not-used-in-this-suite',
      name: `Test ${roleName}`,
      roleId: role!.id,
    })
    .returning();
  return { roleId: role!.id, user: user! };
}

async function createBranch(code: string): Promise<string> {
  const [branch] = await db
    .insert(branches)
    .values({ societyId: societyRowId, code, name: `Branch ${code}` })
    .returning();
  return branch!.id;
}

async function insertPermission(key: string): Promise<string> {
  let [permission] = await db.select().from(permissions).where(eq(permissions.key, key)).limit(1);
  if (!permission) {
    [permission] = await db.insert(permissions).values({ key }).returning();
  }
  return permission!.id;
}

/** Insert permission rows and grant exactly the requested keys to the role. */
async function grantPermissions(roleId: string, keys: readonly string[]): Promise<void> {
  for (const key of keys) {
    const permissionId = await insertPermission(key);
    await db
      .insert(rolePermissions)
      .values({ roleId, permissionId })
      .onConflictDoNothing();
  }
}

let societyRowId: string;

beforeEach(async () => {
  const test = await createTestDb();
  closeDb = test.close;
  currentUser.value = undefined;
  invalidatePermissionCache();
  const [tenant] = await db
    .insert(society)
    .values({ name: 'Test Society', shortName: 'TST' })
    .returning();
  societyRowId = tenant!.id;
});

afterEach(async () => {
  invalidatePermissionCache();
  currentUser.value = undefined;
  await closeDb();
});

describe('permission catalog', () => {
  it('exposes the exact permission keys and values used across the app', () => {
    expect(Object.values(PERMISSIONS)).toEqual([
      'member.view',
      'member.create',
      'member.edit',
      'branch.view',
      'branch.manage',
      'user.manage',
      'ledger.view',
      'ledger.post',
      'ledger.reverse',
      'rules.configure',
      'rules.verify',
      'audit.view',
      'import.run',
      'savings.view',
      'savings.open',
      'savings.transact',
      'savings.reverse',
      'kyc.view',
    ]);
    expect(ALL_PERMISSIONS).toHaveLength(Object.values(PERMISSIONS).length);
  });

  it('exposes the savings permission keys with their exact values', () => {
    expect({
      SAVINGS_VIEW: PERMISSIONS.SAVINGS_VIEW,
      SAVINGS_OPEN: PERMISSIONS.SAVINGS_OPEN,
      SAVINGS_TRANSACT: PERMISSIONS.SAVINGS_TRANSACT,
      SAVINGS_REVERSE: PERMISSIONS.SAVINGS_REVERSE,
    }).toEqual({
      SAVINGS_VIEW: 'savings.view',
      SAVINGS_OPEN: 'savings.open',
      SAVINGS_TRANSACT: 'savings.transact',
      SAVINGS_REVERSE: 'savings.reverse',
    });
  });
});

describe('savings permission defaults', () => {
  function savingsGrants(roleName: string): string[] {
    return [...(DEFAULT_ROLE_PERMISSIONS[roleName] ?? [])]
      .filter((permission) => permission.startsWith('savings.'))
      .sort();
  }

  it('gives admin every savings permission and each other role exactly its savings grants', () => {
    expect(DEFAULT_ROLE_PERMISSIONS.admin).toEqual(ALL_PERMISSIONS);
    expect(savingsGrants('admin')).toEqual([
      'savings.open',
      'savings.reverse',
      'savings.transact',
      'savings.view',
    ]);
    expect(savingsGrants('manager')).toEqual(['savings.open', 'savings.transact', 'savings.view']);
    expect(savingsGrants('accountant')).toEqual([
      'savings.open',
      'savings.transact',
      'savings.view',
    ]);
    expect(savingsGrants('collector')).toEqual(['savings.transact', 'savings.view']);
    expect(savingsGrants('viewer')).toEqual(['savings.view']);
  });
});

describe('kyc permission defaults', () => {
  it('grants full KYC access to admin, manager and accountant only', () => {
    expect(DEFAULT_ROLE_PERMISSIONS.admin).toContain(PERMISSIONS.KYC_VIEW);
    expect(DEFAULT_ROLE_PERMISSIONS.manager).toContain(PERMISSIONS.KYC_VIEW);
    expect(DEFAULT_ROLE_PERMISSIONS.accountant).toContain(PERMISSIONS.KYC_VIEW);
    expect(DEFAULT_ROLE_PERMISSIONS.collector).not.toContain(PERMISSIONS.KYC_VIEW);
    expect(DEFAULT_ROLE_PERMISSIONS.viewer).not.toContain(PERMISSIONS.KYC_VIEW);
  });
});

describe('hasPermission', () => {
  it('grants a viewer member.view but not member.create from rolePermissions', async () => {
    const { roleId, user } = await createUserWithRole('viewer');
    // Both permission rows exist; only member.view is attached to the role.
    await insertPermission(PERMISSIONS.MEMBER_CREATE);
    await grantPermissions(roleId, [PERMISSIONS.MEMBER_VIEW]);
    await refreshAccess(user);

    expect(hasPermission(user, PERMISSIONS.MEMBER_VIEW)).toBe(true);
    expect(hasPermission(user, PERMISSIONS.MEMBER_CREATE)).toBe(false);
  });

  it('reflects a permission-matrix change only after invalidatePermissionCache', async () => {
    const { roleId, user } = await createUserWithRole('viewer');
    await grantPermissions(roleId, [PERMISSIONS.MEMBER_VIEW]);
    await refreshAccess(user);
    expect(hasPermission(user, PERMISSIONS.MEMBER_CREATE)).toBe(false);

    await grantPermissions(roleId, [PERMISSIONS.MEMBER_CREATE]);
    // The in-memory cache still holds the old matrix until it is invalidated.
    expect(hasPermission(user, PERMISSIONS.MEMBER_CREATE)).toBe(false);

    invalidatePermissionCache();
    await refreshAccess(user);
    expect(hasPermission(user, PERMISSIONS.MEMBER_CREATE)).toBe(true);
  });

  it('falls back to a least-privilege default matrix for roles with no explicit rows', async () => {
    const admin = await createUserWithRole('admin');
    const viewer = await createUserWithRole('viewer');
    // Migration 0007 seeds the kyc.view catalog row on every fresh database.
    // The bootstrap fallback only applies while the catalog is truly empty.
    await db.delete(permissions);
    await refreshAccess(admin.user);
    await refreshAccess(viewer.user);

    expect(hasPermission(admin.user, PERMISSIONS.USER_MANAGE)).toBe(true);
    expect(hasPermission(viewer.user, PERMISSIONS.MEMBER_VIEW)).toBe(true);
    expect(hasPermission(viewer.user, PERMISSIONS.MEMBER_CREATE)).toBe(false);
  });

  it('does not default-allow a role named admin once the matrix is configured', async () => {
    // Any permission row makes role_permissions authoritative for every role.
    const other = await createUserWithRole('viewer');
    await grantPermissions(other.roleId, [PERMISSIONS.MEMBER_VIEW]);
    const admin = await createUserWithRole('admin');
    await grantPermissions(admin.roleId, [PERMISSIONS.MEMBER_VIEW]);
    await refreshAccess(admin.user);
    expect(hasPermission(admin.user, PERMISSIONS.MEMBER_VIEW)).toBe(true);

    // Removing all grants must revoke everything, despite the role name.
    await db.delete(rolePermissions).where(eq(rolePermissions.roleId, admin.roleId));
    invalidatePermissionCache();
    await refreshAccess(admin.user);

    expect(hasPermission(admin.user, PERMISSIONS.MEMBER_VIEW)).toBe(false);
    expect(hasPermission(admin.user, PERMISSIONS.BRANCH_MANAGE)).toBe(false);
    expect(hasPermission(admin.user, PERMISSIONS.IMPORT_RUN)).toBe(false);
  });
});

describe('assertPermission', () => {
  it('returns the current user when the permission is granted', async () => {
    const { roleId, user } = await createUserWithRole('viewer');
    await grantPermissions(roleId, [PERMISSIONS.MEMBER_VIEW]);
    currentUser.value = user;

    expect(await assertPermission(PERMISSIONS.MEMBER_VIEW)).toBe(user);
  });

  it('throws ForbiddenError when the current user lacks the permission', async () => {
    const { roleId, user } = await createUserWithRole('viewer');
    await grantPermissions(roleId, [PERMISSIONS.MEMBER_VIEW]);
    currentUser.value = user;

    await expect(assertPermission(PERMISSIONS.USER_MANAGE)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('propagates an authentication failure instead of treating it as a permission grant', async () => {
    await expect(assertPermission(PERMISSIONS.MEMBER_VIEW)).rejects.toThrow('not signed in');
  });
});

describe('branch scoping', () => {
  it('assertBranchAccess throws for a branch outside the user assignments', async () => {
    const { user } = await createUserWithRole('viewer');
    const allowed = await createBranch('KA');
    const denied = await createBranch('MH');
    await db.insert(userBranches).values({ userId: user.id, branchId: allowed });
    await refreshAccess(user);

    expect(() => assertBranchAccess(user, allowed)).not.toThrow();
    expect(() => assertBranchAccess(user, denied)).toThrow(ForbiddenError);
  });

  it('gives admins wildcard scope and accepts any branch id', async () => {
    const { user } = await createUserWithRole('admin');
    await refreshAccess(user);

    expect(scopedBranches(user)).toEqual(['*']);
    expect(() => assertBranchAccess(user, randomUUID())).not.toThrow();
  });

  it('lists only assigned branches and refreshes scope after invalidatePermissionCache', async () => {
    const { user } = await createUserWithRole('collector');
    const first = await createBranch('KA');
    const second = await createBranch('MH');
    await db.insert(userBranches).values({ userId: user.id, branchId: first });
    await refreshAccess(user);
    expect(scopedBranches(user)).toEqual([first]);

    await db.insert(userBranches).values({ userId: user.id, branchId: second });
    expect(scopedBranches(user)).toEqual([first]);

    invalidatePermissionCache();
    await refreshAccess(user);
    expect(scopedBranches(user)).toEqual([first, second]);
  });

  it('fails closed for a user whose access context has not been loaded', async () => {
    const { user } = await createUserWithRole('viewer');
    const branchId = await createBranch('KA');

    expect(scopedBranches(user)).toEqual([]);
    expect(() => assertBranchAccess(user, branchId)).toThrow(ForbiddenError);
  });
});

describe('transaction-local authorization', () => {
  it('reads grants and branch links from the supplied handle, and fails closed after revocation', async () => {
    const { roleId, user } = await createUserWithRole('collector');
    await grantPermissions(roleId, [PERMISSIONS.SAVINGS_TRANSACT]);
    const allowed = await createBranch('KA');
    const denied = await createBranch('MH');
    await db.insert(userBranches).values({ userId: user.id, branchId: allowed });

    await expect(
      assertTxAccess(db, user.id, PERMISSIONS.SAVINGS_TRANSACT, allowed),
    ).resolves.toBeUndefined();
    await expect(
      assertTxAccess(db, user.id, PERMISSIONS.SAVINGS_TRANSACT, denied),
    ).rejects.toBeInstanceOf(ForbiddenError);

    await db.delete(userBranches).where(eq(userBranches.userId, user.id));
    await expect(
      assertTxAccess(db, user.id, PERMISSIONS.SAVINGS_TRANSACT, allowed),
    ).rejects.toBeInstanceOf(ForbiddenError);

    await db.insert(userBranches).values({ userId: user.id, branchId: allowed });
    await db.delete(rolePermissions).where(eq(rolePermissions.roleId, roleId));
    await expect(
      assertTxAccess(db, user.id, PERMISSIONS.SAVINGS_TRANSACT, allowed),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('fails closed for an inactive actor and once the configured matrix has no matching grant', async () => {
    const { roleId, user } = await createUserWithRole('collector');
    const branchId = await createBranch('KA');
    await db.insert(userBranches).values({ userId: user.id, branchId });
    await grantPermissions(roleId, [PERMISSIONS.MEMBER_VIEW]);

    await expect(
      assertTxAccess(db, user.id, PERMISSIONS.SAVINGS_TRANSACT, branchId),
    ).rejects.toBeInstanceOf(ForbiddenError);

    await db.update(users).set({ isActive: false }).where(eq(users.id, user.id));
    await expect(
      assertTxAccess(db, user.id, PERMISSIONS.MEMBER_VIEW, branchId),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('keeps admin branch scope unrestricted but still requires an explicit grant once configured', async () => {
    const { roleId, user } = await createUserWithRole('admin');
    await grantPermissions(roleId, [PERMISSIONS.SAVINGS_TRANSACT]);

    await expect(
      assertTxAccess(db, user.id, PERMISSIONS.SAVINGS_TRANSACT, randomUUID()),
    ).resolves.toBeUndefined();
    await expect(
      assertTxAccess(db, user.id, PERMISSIONS.MEMBER_VIEW, randomUUID()),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('uses bootstrap defaults only while the permission catalog is empty', async () => {
    const { user } = await createUserWithRole('collector');
    const branchId = await createBranch('KA');
    await db.insert(userBranches).values({ userId: user.id, branchId });
    // Migration 0007 seeds the kyc.view catalog row; clear it to exercise the
    // never-configured bootstrap path.
    await db.delete(permissions);

    await expect(
      assertTxAccess(db, user.id, PERMISSIONS.SAVINGS_TRANSACT, branchId),
    ).resolves.toBeUndefined();
    expect(await db.select().from(permissions)).toHaveLength(0);
  });
});
