import { and, asc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import {
  branches,
  collectionCenters,
  db,
  groups,
  society,
  users,
  type User,
} from '../../db';
import { appendAudit } from '../audit';
import {
  assertBranchAccess,
  ForbiddenError,
  hasPermission,
  PERMISSIONS,
  refreshAccess,
  scopedBranches,
} from '../rbac/guards';
import type { Permission } from '../rbac/permissions';

/** Shared validation for the branch form and service mutations. */
export const branchSchema = z.object({
  code: z
    .string()
    .trim()
    .min(1, 'Branch code is required')
    .max(32)
    .regex(/^[A-Za-z0-9_-]+$/, 'Use letters, numbers, hyphens or underscores only'),
  name: z.string().trim().min(1, 'Branch name is required').max(120),
});

export const collectionCenterSchema = z.object({
  branchId: z.uuid(),
  code: z.string().trim().min(1).max(32).nullish(),
  name: z.string().trim().min(1, 'Collection centre name is required').max(120),
});

export const groupSchema = z.object({
  branchId: z.uuid(),
  code: z.string().trim().min(1).max(32).nullish(),
  name: z.string().trim().min(1, 'Group name is required').max(120),
});

export type BranchInput = z.infer<typeof branchSchema>;
export type CollectionCenterInput = z.infer<typeof collectionCenterSchema>;
export type GroupInput = z.infer<typeof groupSchema>;

export type Branch = typeof branches.$inferSelect;
export type CollectionCenter = typeof collectionCenters.$inferSelect;
export type Group = typeof groups.$inferSelect;

export class DuplicateBranchCodeError extends Error {
  constructor(code: string) {
    super(`Branch code already exists: ${code}`);
    this.name = 'DuplicateBranchCodeError';
  }
}

/**
 * Reload the actor's grants from the database on every call: the actor id
 * comes from a caller, so a browser-supplied identity can never inherit a
 * cached privilege or bypass the permission matrix.
 */
async function authorizeActor(actorId: string, permission: Permission): Promise<User> {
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

/**
 * Branch ids the actor may read: `undefined` means unrestricted (admin),
 * while an empty array means the actor has no assignments and sees nothing.
 */
function scopedBranchIds(actor: User): string[] | undefined {
  const scope = scopedBranches(actor);
  return scope.includes('*') ? undefined : scope;
}

export async function listBranches(actorId: string): Promise<Branch[]> {
  const actor = await authorizeActor(actorId, PERMISSIONS.BRANCH_VIEW);
  const scope = scopedBranchIds(actor);
  if (scope?.length === 0) {
    return [];
  }
  return db
    .select()
    .from(branches)
    .where(scope ? inArray(branches.id, scope) : undefined)
    .orderBy(asc(branches.code));
}

export async function createBranch(
  input: { code: string; name: string },
  actorId: string,
): Promise<Branch> {
  const actor = await authorizeActor(actorId, PERMISSIONS.BRANCH_MANAGE);
  const data = branchSchema.parse(input);

  return db.transaction(async (tx) => {
    const [tenant] = await tx.select({ id: society.id }).from(society).limit(1);
    if (!tenant) {
      throw new Error('A society must be configured before creating branches');
    }
    const [duplicate] = await tx
      .select({ id: branches.id })
      .from(branches)
      .where(eq(branches.code, data.code))
      .limit(1);
    if (duplicate) {
      throw new DuplicateBranchCodeError(data.code);
    }

    const [created] = await tx
      .insert(branches)
      .values({ societyId: tenant.id, code: data.code, name: data.name })
      .returning();
    if (!created) {
      throw new Error('Branch insert did not return a row');
    }
    await appendAudit(
      {
        actorId: actor.id,
        branchId: created.id,
        action: 'branch.create',
        entityType: 'branch',
        entityId: created.id,
        before: null,
        after: created,
      },
      tx,
    );
    return created;
  });
}

export async function updateBranch(
  id: string,
  input: Partial<BranchInput>,
  actorId: string,
): Promise<Branch> {
  const actor = await authorizeActor(actorId, PERMISSIONS.BRANCH_MANAGE);
  const patch = branchSchema.partial().parse(input);

  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(branches).where(eq(branches.id, id)).limit(1);
    if (!existing) {
      throw new Error(`Branch not found: ${id}`);
    }
    assertBranchAccess(actor, existing.id);

    if (patch.code !== undefined && patch.code !== existing.code) {
      const [duplicate] = await tx
        .select({ id: branches.id })
        .from(branches)
        .where(eq(branches.code, patch.code))
        .limit(1);
      if (duplicate) {
        throw new DuplicateBranchCodeError(patch.code);
      }
    }

    const [updated] = await tx
      .update(branches)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(branches.id, id))
      .returning();
    if (!updated) {
      throw new Error(`Branch update did not return a row: ${id}`);
    }
    await appendAudit(
      {
        actorId: actor.id,
        branchId: updated.id,
        action: 'branch.update',
        entityType: 'branch',
        entityId: updated.id,
        before: existing,
        after: updated,
      },
      tx,
    );
    return updated;
  });
}

export async function listCollectionCenters(actorId: string): Promise<CollectionCenter[]> {
  const actor = await authorizeActor(actorId, PERMISSIONS.BRANCH_VIEW);
  const scope = scopedBranchIds(actor);
  if (scope?.length === 0) {
    return [];
  }
  return db
    .select()
    .from(collectionCenters)
    .where(scope ? inArray(collectionCenters.branchId, scope) : undefined)
    .orderBy(asc(collectionCenters.name));
}

export async function createCollectionCenter(
  input: CollectionCenterInput,
  actorId: string,
): Promise<CollectionCenter> {
  const actor = await authorizeActor(actorId, PERMISSIONS.BRANCH_MANAGE);
  const data = collectionCenterSchema.parse(input);
  assertBranchAccess(actor, data.branchId);

  return db.transaction(async (tx) => {
    const [branch] = await tx
      .select({ id: branches.id })
      .from(branches)
      .where(eq(branches.id, data.branchId))
      .limit(1);
    if (!branch) {
      throw new Error(`Branch not found: ${data.branchId}`);
    }
    const [created] = await tx
      .insert(collectionCenters)
      .values({ branchId: data.branchId, code: data.code ?? null, name: data.name })
      .returning();
    if (!created) {
      throw new Error('Collection centre insert did not return a row');
    }
    await appendAudit(
      {
        actorId: actor.id,
        branchId: created.branchId,
        action: 'collectionCenter.create',
        entityType: 'collectionCenter',
        entityId: created.id,
        before: null,
        after: created,
      },
      tx,
    );
    return created;
  });
}

export async function listGroups(actorId: string): Promise<Group[]> {
  const actor = await authorizeActor(actorId, PERMISSIONS.BRANCH_VIEW);
  const scope = scopedBranchIds(actor);
  if (scope?.length === 0) {
    return [];
  }
  return db
    .select()
    .from(groups)
    .where(scope ? inArray(groups.branchId, scope) : undefined)
    .orderBy(asc(groups.name));
}

export async function createGroup(input: GroupInput, actorId: string): Promise<Group> {
  const actor = await authorizeActor(actorId, PERMISSIONS.BRANCH_MANAGE);
  const data = groupSchema.parse(input);
  assertBranchAccess(actor, data.branchId);

  return db.transaction(async (tx) => {
    const [branch] = await tx
      .select({ id: branches.id })
      .from(branches)
      .where(eq(branches.id, data.branchId))
      .limit(1);
    if (!branch) {
      throw new Error(`Branch not found: ${data.branchId}`);
    }
    const [created] = await tx
      .insert(groups)
      .values({ branchId: data.branchId, code: data.code ?? null, name: data.name })
      .returning();
    if (!created) {
      throw new Error('Group insert did not return a row');
    }
    await appendAudit(
      {
        actorId: actor.id,
        branchId: created.branchId,
        action: 'group.create',
        entityType: 'group',
        entityId: created.id,
        before: null,
        after: created,
      },
      tx,
    );
    return created;
  });
}
