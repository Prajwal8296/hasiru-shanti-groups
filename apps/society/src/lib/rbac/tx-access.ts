import { and, eq } from 'drizzle-orm';
import {
  permissions,
  rolePermissions,
  roles,
  userBranches,
  users,
  type Db,
} from '../../db';
import {
  ALL_PERMISSIONS,
  DEFAULT_ROLE_PERMISSIONS,
  ForbiddenError,
  type Permission,
} from './permissions';

/**
 * Authorize a write from rows read through its own transaction.
 *
 * The cache-backed guards are refreshed before a transaction opens (PGlite's
 * shared connection cannot serve another query while a transaction is in
 * flight), so a grant or branch assignment revoked in that window would
 * otherwise still authorize one posting. This helper deliberately never reads
 * the caches: it re-reads the actor, role, permission matrix and branch links
 * through the supplied transaction and fails closed on missing or inactive
 * rows. It is used by every money-moving savings path.
 */
export async function assertTxAccess(
  tx: Db,
  actorId: string,
  permission: Permission,
  branchId: string,
): Promise<void> {
  const [actor] = await tx
    .select({ id: users.id, roleId: users.roleId })
    .from(users)
    .where(and(eq(users.id, actorId), eq(users.isActive, true)))
    .limit(1);
  if (!actor) {
    throw new ForbiddenError('Unknown or inactive actor');
  }

  const [role] = await tx
    .select({ name: roles.name })
    .from(roles)
    .where(eq(roles.id, actor.roleId))
    .limit(1);
  const roleName = role?.name;

  // A configured `permissions` row makes `role_permissions` authoritative for
  // every role, admin included. The bootstrap defaults only apply to a database
  // whose matrix has never been configured.
  const [configured] = await tx.select({ id: permissions.id }).from(permissions).limit(1);
  const effective = new Set<Permission>();
  if (!configured) {
    for (const key of DEFAULT_ROLE_PERMISSIONS[roleName ?? ''] ?? []) {
      effective.add(key);
    }
  } else {
    const grants = await tx
      .select({ key: permissions.key })
      .from(rolePermissions)
      .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
      .where(eq(rolePermissions.roleId, actor.roleId));
    for (const grant of grants) {
      if ((ALL_PERMISSIONS as readonly string[]).includes(grant.key)) {
        effective.add(grant.key as Permission);
      }
    }
  }
  if (!effective.has(permission)) {
    throw new ForbiddenError(`Missing permission: ${permission}`);
  }

  // Admin remains unrestricted at the branch level; every other role sees only
  // the branch links committed at the moment this transaction read them.
  if (roleName !== 'admin') {
    const links = await tx
      .select({ branchId: userBranches.branchId })
      .from(userBranches)
      .where(eq(userBranches.userId, actor.id));
    if (!links.some((link) => link.branchId === branchId)) {
      throw new ForbiddenError(`No access to branch: ${branchId}`);
    }
  }
}
