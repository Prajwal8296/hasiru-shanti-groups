import { and, asc, eq, inArray, ne } from 'drizzle-orm';
import { z } from 'zod';
import { hashPassword } from '../auth/password';
import { appendAudit } from '../audit';
import { db, type Db } from '../../db/client';
import {
  branches,
  permissions,
  rolePermissions,
  roles,
  userBranches,
  users,
  type User,
} from '../../db/schema';
import {
  assertBranchAccess,
  cachedRoleName,
  ForbiddenError,
  hasPermission,
  invalidatePermissionCache,
  refreshAccess,
  scopedBranches,
} from '../rbac/guards';
import { ALL_PERMISSIONS, PERMISSIONS, type Permission } from '../rbac/permissions';

export type { User } from '../../db/schema';

/** What the user list shows; branch ids are limited to the actor's scope. */
export type UserSummary = {
  id: string;
  email: string;
  name: string;
  roleId: string;
  roleName: string;
  isActive: boolean;
  branchIds: string[];
};

export type RoleOption = { id: string; name: string; description: string | null };
export type ManageableBranch = { id: string; code: string; name: string };
export type RoleMatrixRow = RoleOption & { grants: Permission[] };

export const createUserSchema = z.object({
  email: z.email().transform((value) => value.toLowerCase()),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  roleId: z.uuid(),
  branchIds: z.array(z.uuid()),
});

export const setUserBranchesSchema = z.array(z.uuid());

/** Unknown keys are rejected: the browser cannot invent a permission. */
export const setRolePermissionsSchema = z
  .array(z.string())
  .refine((keys) => keys.every((key) => (ALL_PERMISSIONS as readonly string[]).includes(key)), {
    message: 'Unknown permission',
  });

export type CreateUserInput = z.infer<typeof createUserSchema>;

/**
 * Reload the actor from the database on every call: the actor id is supplied
 * by a caller, so a browser-supplied identity can never inherit a cached
 * privilege or a stale branch scope.
 */
async function authorizeActor(actorId: string): Promise<User> {
  const [actor] = await db
    .select()
    .from(users)
    .where(eq(users.id, actorId))
    .limit(1);
  if (!actor || !actor.isActive) {
    throw new ForbiddenError('Unknown or inactive actor');
  }
  await refreshAccess(actor);
  if (!hasPermission(actor, PERMISSIONS.USER_MANAGE)) {
    throw new ForbiddenError(`Missing permission: ${PERMISSIONS.USER_MANAGE}`);
  }
  return actor;
}

/** `undefined` means unrestricted (admin); an empty array means no access. */
function scopedBranchIds(actor: User): string[] | undefined {
  const scope = scopedBranches(actor);
  return scope.includes('*') ? undefined : scope;
}

function inScope(actor: User, branchId: string): boolean {
  const scope = scopedBranches(actor);
  return scope.includes('*') || scope.includes(branchId);
}

async function assertRoleExists(roleId: string): Promise<void> {
  const [role] = await db.select({ id: roles.id }).from(roles).where(eq(roles.id, roleId)).limit(1);
  if (!role) {
    throw new Error(`Role not found: ${roleId}`);
  }
}

async function assertBranchesExist(branchIds: readonly string[]): Promise<void> {
  if (branchIds.length === 0) {
    return;
  }
  const found = await db
    .select({ id: branches.id })
    .from(branches)
    .where(inArray(branches.id, [...branchIds]));
  if (found.length !== branchIds.length) {
    throw new Error('Branch not found');
  }
}

/** Role name as stored; the seeded admin role is the protected one. */
async function roleName(tx: Db, roleId: string): Promise<string | undefined> {
  const [row] = await tx.select({ name: roles.name }).from(roles).where(eq(roles.id, roleId)).limit(1);
  return row?.name;
}

/** Whether a role currently holds `user.manage` in the authoritative matrix. */
async function roleGrantsManage(tx: Db, roleId: string): Promise<boolean> {
  const [grant] = await tx
    .select({ id: permissions.id })
    .from(rolePermissions)
    .innerJoin(permissions, eq(permissions.id, rolePermissions.permissionId))
    .where(and(eq(rolePermissions.roleId, roleId), eq(permissions.key, PERMISSIONS.USER_MANAGE)))
    .limit(1);
  return grant !== undefined;
}

/** Active users with `user.manage`, optionally excluding a user or a role. */
async function activeManagers(
  tx: Db,
  exclude: { userId?: string; roleId?: string } = {},
): Promise<number> {
  const conditions = [eq(users.isActive, true), eq(permissions.key, PERMISSIONS.USER_MANAGE)];
  if (exclude.userId !== undefined) {
    conditions.push(ne(users.id, exclude.userId));
  }
  if (exclude.roleId !== undefined) {
    conditions.push(ne(users.roleId, exclude.roleId));
  }
  const rows = await tx
    .selectDistinct({ id: users.id })
    .from(users)
    .innerJoin(rolePermissions, eq(rolePermissions.roleId, users.roleId))
    .innerJoin(permissions, eq(permissions.id, rolePermissions.permissionId))
    .where(and(...conditions));
  return rows.length;
}

/** Active users holding the protected admin role, excluding one user. */
async function activeAdmins(tx: Db, excludeUserId?: string): Promise<number> {
  const [adminRole] = await tx
    .select({ id: roles.id })
    .from(roles)
    .where(eq(roles.name, 'admin'))
    .limit(1);
  if (!adminRole) {
    return 0;
  }
  const rows = await tx
    .select({ id: users.id })
    .from(users)
    .where(
      excludeUserId === undefined
        ? and(eq(users.isActive, true), eq(users.roleId, adminRole.id))
        : and(
            eq(users.isActive, true),
            eq(users.roleId, adminRole.id),
            ne(users.id, excludeUserId),
          ),
    );
  return rows.length;
}

/**
 * Audit rows require a real branch id. Prefer the branch being changed, then
 * any branch the actor may access, so a scoped manager never writes an audit
 * row for a branch outside their assignment.
 */
async function resolveAuditBranch(
  tx: Db,
  actor: User,
  preferred: readonly string[],
): Promise<string> {
  for (const branchId of preferred) {
    if (!inScope(actor, branchId)) {
      continue;
    }
    const [branch] = await tx
      .select({ id: branches.id })
      .from(branches)
      .where(eq(branches.id, branchId))
      .limit(1);
    if (branch) {
      return branch.id;
    }
  }
  const scope = scopedBranchIds(actor);
  const [branch] = await tx
    .select({ id: branches.id })
    .from(branches)
    .where(scope ? inArray(branches.id, scope) : undefined)
    .limit(1);
  if (!branch) {
    throw new Error('A branch must exist before users can be administered');
  }
  return branch.id;
}

/**
 * Drop the whole permission/branch cache, then re-prime every active user.
 * The synchronous `hasPermission` and `cachedBranches` guards are cold until
 * refreshed, and a matrix edit must be visible in the same request.
 */
async function invalidateAndRefreshAll(): Promise<void> {
  invalidatePermissionCache();
  // Re-read every row after the mutation: the caller's `actor` object may
  // carry the pre-mutation roleId (self role changes) and would re-prime the
  // old role instead of the new one.
  const all = await db.select().from(users).where(eq(users.isActive, true));
  for (const user of all) {
    await refreshAccess(user);
  }
}

/** Load an active target only when it shares at least one branch with the actor. */
async function loadTarget(userId: string, actor: User): Promise<{ user: User; branchIds: string[] }> {
  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!user || !user.isActive) {
    throw new Error(`User not found: ${userId}`);
  }
  const links = await db
    .select({ branchId: userBranches.branchId })
    .from(userBranches)
    .where(eq(userBranches.userId, userId));
  const branchIds = links.map((link) => link.branchId);
  const scope = scopedBranchIds(actor);
  if (scope && !branchIds.some((branchId) => scope.includes(branchId))) {
    throw new ForbiddenError(`No access to user: ${userId}`);
  }
  return { user, branchIds };
}

export async function listUsers(actorId: string): Promise<UserSummary[]> {
  const actor = await authorizeActor(actorId);
  const scope = scopedBranchIds(actor);
  if (scope?.length === 0) {
    return [];
  }

  const selection = db
    .selectDistinct({
      id: users.id,
      email: users.email,
      name: users.name,
      roleId: users.roleId,
      roleName: roles.name,
      isActive: users.isActive,
    })
    .from(users)
    .innerJoin(roles, eq(users.roleId, roles.id));
  const rows = scope
    ? await selection
        .innerJoin(userBranches, eq(userBranches.userId, users.id))
        .where(inArray(userBranches.branchId, scope))
        .orderBy(asc(users.email))
    : await selection.orderBy(asc(users.email));

  if (rows.length === 0) {
    return [];
  }
  const links = await db
    .select({ userId: userBranches.userId, branchId: userBranches.branchId })
    .from(userBranches)
    .where(
      inArray(
        userBranches.userId,
        rows.map((row) => row.id),
      ),
    );
  const byUser = new Map<string, string[]>();
  for (const link of links) {
    if (scope && !scope.includes(link.branchId)) {
      continue;
    }
    const list = byUser.get(link.userId) ?? [];
    list.push(link.branchId);
    byUser.set(link.userId, list);
  }
  return rows.map((row) => ({
    ...row,
    branchIds: (byUser.get(row.id) ?? []).sort(),
  }));
}

export async function createUser(input: CreateUserInput, actorId: string): Promise<User> {
  const actor = await authorizeActor(actorId);
  const data = createUserSchema.parse(input);
  if ((await roleName(db, data.roleId)) === 'admin' && cachedRoleName(actor) !== 'admin') {
    throw new ForbiddenError('Only an admin may create an admin account');
  }
  const branchIds = [...new Set(data.branchIds)];
  for (const branchId of branchIds) {
    assertBranchAccess(actor, branchId);
  }
  await assertRoleExists(data.roleId);
  await assertBranchesExist(branchIds);

  // Argon2 is deliberately outside the transaction so no lock is held while
  // hashing; a duplicate email is rejected by the unique index on write.
  const passwordHash = await hashPassword(data.password);
  return db.transaction(async (tx) => {
    const [created] = await tx
      .insert(users)
      .values({
        email: data.email,
        passwordHash,
        name: data.email.split('@')[0] || data.email,
        roleId: data.roleId,
      })
      .returning();
    if (!created) {
      throw new Error('User insert did not return a row');
    }
    if (branchIds.length > 0) {
      await tx
        .insert(userBranches)
        .values(branchIds.map((branchId) => ({ userId: created.id, branchId })));
    }
    await appendAudit(
      {
        actorId: actor.id,
        branchId: await resolveAuditBranch(tx, actor, branchIds),
        action: 'user.create',
        entityType: 'user',
        entityId: created.id,
        before: null,
        after: { email: created.email, name: created.name, roleId: created.roleId, branchIds },
      },
      tx,
    );
    return created;
  });
}

export async function assignRole(userId: string, roleId: string, actorId: string): Promise<void> {
  const actor = await authorizeActor(actorId);
  if (userId === actor.id) {
    // Self-service role changes would let any user.manage holder promote
    // themselves to admin. Another administrator must do it.
    throw new ForbiddenError('You cannot change your own role');
  }
  const { user: target, branchIds } = await loadTarget(userId, actor);
  await assertRoleExists(roleId);

  await db.transaction(async (tx) => {
    const beforeAdmin = (await roleName(tx, target.roleId)) === 'admin';
    const afterAdmin = (await roleName(tx, roleId)) === 'admin';
    if (beforeAdmin && !afterAdmin && (await activeAdmins(tx)) <= 1) {
      throw new ForbiddenError('Cannot demote the last admin');
    }
    const beforeManage = await roleGrantsManage(tx, target.roleId);
    const afterManage = await roleGrantsManage(tx, roleId);
    if (beforeManage && !afterManage && (await activeManagers(tx)) <= 1) {
      throw new ForbiddenError('Cannot remove the last user.manage holder');
    }

    await tx
      .update(users)
      .set({ roleId, updatedAt: new Date() })
      .where(eq(users.id, userId));
    await appendAudit(
      {
        actorId: actor.id,
        branchId: await resolveAuditBranch(tx, actor, branchIds),
        action: 'user.role.assign',
        entityType: 'user',
        entityId: userId,
        before: { roleId: target.roleId },
        after: { roleId },
      },
      tx,
    );
  });
  await invalidateAndRefreshAll();
}

export async function setUserBranches(
  userId: string,
  branchIds: string[],
  actorId: string,
): Promise<void> {
  const actor = await authorizeActor(actorId);
  if (userId === actor.id) {
    throw new ForbiddenError('You cannot change your own branch assignments');
  }
  const { branchIds: previous } = await loadTarget(userId, actor);
  const next = [...new Set(setUserBranchesSchema.parse(branchIds))];
  for (const branchId of next) {
    assertBranchAccess(actor, branchId);
  }
  await assertBranchesExist(next);

  await db.transaction(async (tx) => {
    await tx.delete(userBranches).where(eq(userBranches.userId, userId));
    if (next.length > 0) {
      await tx
        .insert(userBranches)
        .values(next.map((branchId) => ({ userId, branchId })));
    }
    await tx.update(users).set({ updatedAt: new Date() }).where(eq(users.id, userId));
    await appendAudit(
      {
        actorId: actor.id,
        branchId: await resolveAuditBranch(tx, actor, [...next, ...previous]),
        action: 'user.branches.set',
        entityType: 'user',
        entityId: userId,
        before: { branchIds: previous.sort() },
        after: { branchIds: [...next].sort() },
      },
      tx,
    );
  });
  await invalidateAndRefreshAll();
}

/** Authoritative role/permission matrix write; an empty list clears all grants. */
export async function setRolePermissions(
  roleId: string,
  permissionKeys: string[],
  actorId: string,
): Promise<void> {
  const actor = await authorizeActor(actorId);
  const keys = [...new Set(setRolePermissionsSchema.parse(permissionKeys))] as Permission[];
  const [targetRole] = await db
    .select({ name: roles.name })
    .from(roles)
    .where(eq(roles.id, roleId))
    .limit(1);
  if (!targetRole) {
    throw new Error(`Role not found: ${roleId}`);
  }
  const actorIsAdmin = cachedRoleName(actor) === 'admin';
  if (targetRole.name === 'admin' && !actorIsAdmin) {
    throw new ForbiddenError('Only an admin may change the admin role permissions');
  }
  if (roleId === actor.roleId && !actorIsAdmin) {
    throw new ForbiddenError('You cannot change your own role permissions');
  }

  const previousRows = await db
    .select({ key: permissions.key })
    .from(rolePermissions)
    .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
    .where(eq(rolePermissions.roleId, roleId));
  const previous = previousRows.map((row) => row.key);
  // Every accepted key belongs to the closed catalog; make sure its row
  // exists even on a database that has not been seeded yet.
  if (keys.length > 0) {
    await db
      .insert(permissions)
      .values(keys.map((key) => ({ key })))
      .onConflictDoNothing();
  }
  const catalog = keys.length
    ? await db
        .select({ id: permissions.id, key: permissions.key })
        .from(permissions)
        .where(inArray(permissions.key, keys))
    : [];
  if (catalog.length !== keys.length) {
    throw new Error('A permission in the matrix has no catalog row');
  }
  const permissionIds = new Map(catalog.map((row) => [row.key, row.id]));

  await db.transaction(async (tx) => {
    const droppingManage =
      (await roleGrantsManage(tx, roleId)) && !keys.includes(PERMISSIONS.USER_MANAGE);
    if (droppingManage && (await activeManagers(tx, { roleId })) === 0) {
      throw new ForbiddenError('Cannot remove the last user.manage holder');
    }

    await tx.delete(rolePermissions).where(eq(rolePermissions.roleId, roleId));
    if (keys.length > 0) {
      await tx
        .insert(rolePermissions)
        .values(
          keys.map((key) => ({ roleId, permissionId: permissionIds.get(key)! })),
        )
        .onConflictDoNothing();
    }
    await appendAudit(
      {
        actorId: actor.id,
        branchId: await resolveAuditBranch(tx, actor, scopedBranchIds(actor) ?? []),
        action: 'role.permissions.set',
        entityType: 'role',
        entityId: roleId,
        before: { permissions: previous.sort() },
        after: { permissions: [...keys].sort() },
      },
      tx,
    );
  });
  await invalidateAndRefreshAll();
}

/** Roles available for assignment, with their current grants for the matrix. */
export async function listRoleMatrix(actorId: string): Promise<RoleMatrixRow[]> {
  const actor = await authorizeActor(actorId);
  const rows = await db.select().from(roles).orderBy(asc(roles.name));
  const grants = await db
    .select({ roleId: rolePermissions.roleId, key: permissions.key })
    .from(rolePermissions)
    .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id));
  const byRole = new Map<string, Permission[]>();
  for (const grant of grants) {
    if (!(ALL_PERMISSIONS as readonly string[]).includes(grant.key)) {
      continue;
    }
    const list = byRole.get(grant.roleId) ?? [];
    list.push(grant.key as Permission);
    byRole.set(grant.roleId, list);
  }
  return rows.map((role) => ({
    id: role.id,
    name: role.name,
    description: role.description,
    grants: (byRole.get(role.id) ?? []).sort(),
  }));
}

export async function listRoleOptions(actorId: string): Promise<RoleOption[]> {
  await authorizeActor(actorId);
  const rows = await db.select().from(roles).orderBy(asc(roles.name));
  return rows.map(({ id, name, description }) => ({ id, name, description }));
}

/** Only branches inside the actor's scope; admins see every branch. */
export async function listManageableBranches(actorId: string): Promise<ManageableBranch[]> {
  const actor = await authorizeActor(actorId);
  const scope = scopedBranchIds(actor);
  const rows = await db
    .select({ id: branches.id, code: branches.code, name: branches.name })
    .from(branches)
    .where(scope ? inArray(branches.id, scope) : undefined)
    .orderBy(asc(branches.code));
  return rows;
}
