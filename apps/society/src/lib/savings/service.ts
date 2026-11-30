import { and, asc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import {
  branches,
  db,
  savingSchemes,
  society,
  users,
  type User,
} from '../../db';
import { appendAudit } from '../audit';
import {
  assertBranchAccess,
  ForbiddenError,
  hasPermission,
  refreshAccess,
  scopedBranches,
} from '../rbac/guards';
import { PERMISSIONS, type Permission } from '../rbac/permissions';

export type SavingScheme = typeof savingSchemes.$inferSelect;

/** Code and rate rules shared by the schemes form and the service mutation. */
export const schemeSchema = z.object({
  branchId: z.uuid(),
  code: z
    .string()
    .trim()
    .min(1, 'Scheme code is required')
    .max(64)
    .regex(/^[A-Za-z0-9_-]+$/, 'Use letters, numbers, hyphens or underscores for the code'),
  name: z.string().trim().min(1, 'Scheme name is required').max(120),
  rateBps: z
    .number()
    .int('Rate must be a whole number of basis points')
    .min(0, 'Rate cannot be negative')
    .max(10000, 'Rate cannot exceed 10000 basis points'),
});

export type CreateSchemeInput = z.input<typeof schemeSchema>;

export class DuplicateSchemeCodeError extends Error {
  constructor(code: string) {
    super(`Saving scheme code already exists in this branch: ${code}`);
    this.name = 'DuplicateSchemeCodeError';
  }
}

/** Drizzle wraps driver errors; a unique violation lives on `code` or a cause. */
function isUniqueViolation(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const violation = error as { code?: unknown; cause?: unknown };
  return (
    violation.code === '23505' ||
    (violation.cause !== undefined && isUniqueViolation(violation.cause))
  );
}

/** Reload the actor and its grants on every call; never trust browser identity. */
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

/** `undefined` means unrestricted (admin); an empty array sees nothing. */
function scopedBranchIds(actor: User): string[] | undefined {
  const scope = scopedBranches(actor);
  return scope.includes('*') ? undefined : scope;
}

/**
 * Create a scheme in one branch. Codes are unique within a branch; the insert
 * and its audit row share one transaction so a failure leaves no trace.
 */
export async function createScheme(
  input: CreateSchemeInput,
  actorId: string,
): Promise<SavingScheme> {
  const data = schemeSchema.parse(input);
  const actor = await authorizeActor(actorId, PERMISSIONS.SAVINGS_OPEN);
  assertBranchAccess(actor, data.branchId);

  return db.transaction(async (tx) => {
    const [tenant] = await tx.select({ id: society.id }).from(society).limit(1);
    if (!tenant) {
      throw new Error('A society must be configured before creating schemes');
    }
    const [branch] = await tx
      .select({ id: branches.id })
      .from(branches)
      .where(eq(branches.id, data.branchId))
      .limit(1);
    if (!branch) {
      throw new Error(`Branch not found: ${data.branchId}`);
    }
    const [duplicate] = await tx
      .select({ id: savingSchemes.id })
      .from(savingSchemes)
      .where(and(eq(savingSchemes.branchId, data.branchId), eq(savingSchemes.code, data.code)))
      .limit(1);
    if (duplicate) {
      throw new DuplicateSchemeCodeError(data.code);
    }

    let created: SavingScheme | undefined;
    try {
      [created] = await tx
        .insert(savingSchemes)
        .values({
          societyId: tenant.id,
          branchId: data.branchId,
          code: data.code,
          name: data.name,
          rateBps: data.rateBps,
        })
        .returning();
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new DuplicateSchemeCodeError(data.code);
      }
      throw error;
    }
    if (!created) {
      throw new Error('Saving scheme insert did not return a row');
    }

    await appendAudit(
      {
        actorId: actor.id,
        branchId: created.branchId,
        action: 'saving_scheme.create',
        entityType: 'saving_scheme',
        entityId: created.id,
        before: null,
        after: {
          branchId: created.branchId,
          code: created.code,
          name: created.name,
          rateBps: created.rateBps,
        },
      },
      tx,
    );
    return created;
  });
}

/** Read-only, branch-scoped list of schemes visible to the actor. */
export async function listSchemes(actorId: string): Promise<SavingScheme[]> {
  const actor = await authorizeActor(actorId, PERMISSIONS.SAVINGS_VIEW);
  const scope = scopedBranchIds(actor);
  if (scope?.length === 0) {
    return [];
  }
  return db
    .select()
    .from(savingSchemes)
    .where(scope ? inArray(savingSchemes.branchId, scope) : undefined)
    .orderBy(asc(savingSchemes.code), asc(savingSchemes.createdAt));
}
