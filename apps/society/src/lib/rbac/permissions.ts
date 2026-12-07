import { eq } from 'drizzle-orm';
import { db } from '../../db/client';
import {
  permissions,
  rolePermissions,
  roles,
  userBranches,
  type User,
} from '../../db/schema';

/** The complete, closed set of permissions the application understands. */
export const PERMISSIONS = {
  MEMBER_VIEW: 'member.view',
  MEMBER_CREATE: 'member.create',
  MEMBER_EDIT: 'member.edit',
  BRANCH_VIEW: 'branch.view',
  BRANCH_MANAGE: 'branch.manage',
  USER_MANAGE: 'user.manage',
  LEDGER_VIEW: 'ledger.view',
  LEDGER_POST: 'ledger.post',
  LEDGER_REVERSE: 'ledger.reverse',
  RULES_CONFIGURE: 'rules.configure',
  RULES_VERIFY: 'rules.verify',
  AUDIT_VIEW: 'audit.view',
  IMPORT_RUN: 'import.run',
  SAVINGS_VIEW: 'savings.view',
  SAVINGS_OPEN: 'savings.open',
  SAVINGS_TRANSACT: 'savings.transact',
  SAVINGS_REVERSE: 'savings.reverse',
  KYC_VIEW: 'kyc.view',
} as const;

export type Permission = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

export const ALL_PERMISSIONS: readonly Permission[] = Object.values(PERMISSIONS);

export class ForbiddenError extends Error {
  constructor(message = 'Forbidden') {
    super(message);
    this.name = 'ForbiddenError';
  }
}

/**
 * Bootstrap matrix for a database whose permission matrix has not been
 * configured yet. It applies only while the `permissions` table is empty; once
 * any permission row exists, `role_permissions` is the sole source of truth
 * for every role, including admin. Seed writes the explicit grants so a fresh
 * database never depends on this fallback.
 */
export const DEFAULT_ROLE_PERMISSIONS: Readonly<Record<string, readonly Permission[]>> = {
  admin: ALL_PERMISSIONS,
  manager: [
    PERMISSIONS.MEMBER_VIEW,
    PERMISSIONS.MEMBER_CREATE,
    PERMISSIONS.MEMBER_EDIT,
    PERMISSIONS.BRANCH_VIEW,
    PERMISSIONS.LEDGER_VIEW,
    PERMISSIONS.RULES_CONFIGURE,
    PERMISSIONS.RULES_VERIFY,
    PERMISSIONS.AUDIT_VIEW,
    PERMISSIONS.IMPORT_RUN,
    PERMISSIONS.SAVINGS_VIEW,
    PERMISSIONS.SAVINGS_OPEN,
    PERMISSIONS.SAVINGS_TRANSACT,
    PERMISSIONS.KYC_VIEW,
  ],
  accountant: [
    PERMISSIONS.MEMBER_VIEW,
    PERMISSIONS.BRANCH_VIEW,
    PERMISSIONS.LEDGER_VIEW,
    PERMISSIONS.LEDGER_POST,
    PERMISSIONS.LEDGER_REVERSE,
    PERMISSIONS.RULES_CONFIGURE,
    PERMISSIONS.RULES_VERIFY,
    PERMISSIONS.AUDIT_VIEW,
    PERMISSIONS.IMPORT_RUN,
    PERMISSIONS.SAVINGS_VIEW,
    PERMISSIONS.SAVINGS_OPEN,
    PERMISSIONS.SAVINGS_TRANSACT,
    PERMISSIONS.KYC_VIEW,
  ],
  collector: [
    PERMISSIONS.MEMBER_VIEW,
    PERMISSIONS.MEMBER_CREATE,
    PERMISSIONS.MEMBER_EDIT,
    PERMISSIONS.BRANCH_VIEW,
    PERMISSIONS.LEDGER_VIEW,
    PERMISSIONS.SAVINGS_VIEW,
    PERMISSIONS.SAVINGS_TRANSACT,
  ],
  viewer: [
    PERMISSIONS.MEMBER_VIEW,
    PERMISSIONS.BRANCH_VIEW,
    PERMISSIONS.LEDGER_VIEW,
    PERMISSIONS.AUDIT_VIEW,
    PERMISSIONS.SAVINGS_VIEW,
  ],
};

const permissionCache = new Map<string, ReadonlySet<Permission>>();
const roleNameCache = new Map<string, string>();
const branchCache = new Map<string, string[]>();

/**
 * Drop all cached role names, role permissions and branch assignments. Call
 * this after any role, branch-assignment or permission-matrix change.
 */
export function invalidatePermissionCache(): void {
  permissionCache.clear();
  roleNameCache.clear();
  branchCache.clear();
}

/**
 * Load a user's role, effective permissions and branch assignments from the
 * database into the in-memory cache used by the synchronous guards. Called by
 * `requireUser()` and `assertPermission()` on the server, so callers never
 * have to trust data supplied by the browser.
 */
export async function refreshAccess(user: User): Promise<void> {
  const [role] = await db
    .select({ name: roles.name })
    .from(roles)
    .where(eq(roles.id, user.roleId))
    .limit(1);
  const roleName = role?.name;
  if (roleName) {
    roleNameCache.set(user.roleId, roleName);
  } else {
    roleNameCache.delete(user.roleId);
  }

  const [configuredPermission] = await db
    .select({ id: permissions.id })
    .from(permissions)
    .limit(1);
  const grants = await db
    .select({ key: permissions.key })
    .from(rolePermissions)
    .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
    .where(eq(rolePermissions.roleId, user.roleId));
  const knownGrants = grants
    .map((grant) => grant.key)
    .filter((key): key is Permission => (ALL_PERMISSIONS as readonly string[]).includes(key));
  // Name never grants privileges: a configured matrix is authoritative for
  // admin too, so deleting its last grant really revokes everything.
  const effective = !configuredPermission
    ? new Set(DEFAULT_ROLE_PERMISSIONS[roleName ?? ''] ?? [])
    : new Set(knownGrants);
  permissionCache.set(user.roleId, effective);

  const links = await db
    .select({ branchId: userBranches.branchId })
    .from(userBranches)
    .where(eq(userBranches.userId, user.id));
  branchCache.set(
    user.id,
    links.map((link) => link.branchId),
  );
}

/** Synchronous, cache-backed permission check. Cold cache means no grant. */
export function hasPermission(user: User, permission: Permission): boolean {
  return permissionCache.get(user.roleId)?.has(permission) ?? false;
}

/** Cached role name, used by the branch-scope guards. */
export function cachedRoleName(user: User): string | undefined {
  return roleNameCache.get(user.roleId);
}

/** Cached branch ids, used by the branch-scope guards. */
export function cachedBranches(user: User): readonly string[] {
  return branchCache.get(user.id) ?? [];
}
