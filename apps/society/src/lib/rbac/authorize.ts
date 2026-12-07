import { and, eq } from 'drizzle-orm';
import { db, users, type User } from '../../db';
import {
  ForbiddenError,
  hasPermission,
  refreshAccess,
  scopedBranches,
} from './guards';
import type { Permission } from './permissions';

/** Reload the actor and its grants on every call; never trust browser identity. */
export async function authorizeActor(
  actorId: string,
  permission: Permission,
): Promise<User> {
  const [actor] = await db
    .select()
    .from(users)
    .where(and(eq(users.id, actorId), eq(users.isActive, true)))
    .limit(1);
  if (!actor) {
    throw new ForbiddenError('Unknown or inactive actor');
  }
  await refreshAccess(actor);
  if (!hasPermission(actor, permission)) {
    throw new ForbiddenError(`Missing permission: ${permission}`);
  }
  return actor;
}

/** `undefined` means unrestricted (admin); an empty array sees nothing. */
export function scopedBranchIds(actor: User): string[] | undefined {
  const scope = scopedBranches(actor);
  return scope.includes('*') ? undefined : scope;
}
