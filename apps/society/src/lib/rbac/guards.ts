import type { User } from '../../db/schema';
import { requireUser } from '../auth/require-user';
import {
  cachedBranches,
  cachedRoleName,
  ForbiddenError,
  hasPermission,
  refreshAccess,
  type Permission,
} from './permissions';

export {
  ALL_PERMISSIONS,
  DEFAULT_ROLE_PERMISSIONS,
  ForbiddenError,
  PERMISSIONS,
  cachedBranches,
  cachedRoleName,
  hasPermission,
  invalidatePermissionCache,
  refreshAccess,
  type Permission,
} from './permissions';

/** Authorize a signed-in user for a permission, returning the current user. */
export async function assertPermission(permission: Permission): Promise<User> {
  const user = await requireUser();
  // Re-read the matrix on every authorization decision so stale cache entries
  // can never keep a revoked grant alive on the server.
  await refreshAccess(user);
  if (!hasPermission(user, permission)) {
    throw new ForbiddenError(`Missing permission: ${permission}`);
  }
  return user;
}

/** Branch ids the user may access; admins are scoped to every branch. */
export function scopedBranches(user: User): string[] {
  if (cachedRoleName(user) === 'admin') {
    return ['*'];
  }
  return [...cachedBranches(user)];
}

/** Fail closed when a caller tries to act on a branch it is not assigned to. */
export function assertBranchAccess(user: User, branchId: string): void {
  const branches = scopedBranches(user);
  if (branches.includes('*') || branches.includes(branchId)) {
    return;
  }
  throw new ForbiddenError(`No access to branch: ${branchId}`);
}
