import { and, asc, count, eq, ilike, inArray, or, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import {
  branches,
  db,
  members,
  savingAccounts,
  savingSchemes,
  society,
  users,
  type Db,
  type User,
} from '../../db';
import { appendAudit } from '../audit';
import { formatMemberNo } from '../ids';
import { getMember, type Member } from '../members/service';
import {
  assertBranchAccess,
  ForbiddenError,
  hasPermission,
  refreshAccess,
  scopedBranches,
} from '../rbac/guards';
import { PERMISSIONS, type Permission } from '../rbac/permissions';

export type SavingScheme = typeof savingSchemes.$inferSelect;
export type SavingAccount = typeof savingAccounts.$inferSelect;

/** Matches the member and audit list page size. */
export const SAVINGS_ACCOUNTS_PER_PAGE = 30;

/** Page size for the branch-scoped member picker on the account form. */
export const ELIGIBLE_MEMBERS_PER_PAGE = 30;

/** A sequence collision is retried a bounded number of times. */
const MAX_ACCOUNT_OPEN_ATTEMPTS = 3;

/** Shared validation for the account form and the service mutation. */
export const openAccountSchema = z.object({
  branchId: z.uuid(),
  memberId: z.uuid(),
  schemeId: z.uuid(),
});

export type OpenAccountInput = z.input<typeof openAccountSchema>;
export type ListAccountsQuery = { memberId?: string; page: number };

export class DuplicateAccountNoError extends Error {
  constructor(accountNo: string) {
    super(`Account number already exists in this branch: ${accountNo}`);
    this.name = 'DuplicateAccountNoError';
  }
}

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
export async function listSchemes(
  actorId: string,
  permission: Permission = PERMISSIONS.SAVINGS_VIEW,
): Promise<SavingScheme[]> {
  const actor = await authorizeActor(actorId, permission);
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

/** Allocate the next account sequence for a branch using its code as prefix. */
async function nextAccountNo(
  tx: Db,
  branchId: string,
  branchCode: string,
): Promise<string> {
  const existing = await tx
    .select({ accountNo: savingAccounts.accountNo })
    .from(savingAccounts)
    .where(eq(savingAccounts.branchId, branchId));
  const prefix = `${branchCode}-`;
  let last = 0;
  for (const row of existing) {
    if (!row.accountNo.startsWith(prefix)) {
      continue;
    }
    const suffix = row.accountNo.slice(prefix.length);
    if (/^\d+$/.test(suffix)) {
      last = Math.max(last, Number(suffix));
    }
  }
  return formatMemberNo(branchCode, last + 1);
}

/**
 * Open a zero-balance account for a member and scheme in the same branch.
 * Re-checks the member's branch scope and the scheme's branch inside one
 * transaction, so a rejected request leaves neither an account nor audit rows.
 * A sequence collision with a concurrent opener is retried in a fresh
 * transaction that re-reads the latest numbers.
 */
export async function openAccount(
  input: OpenAccountInput,
  actorId: string,
): Promise<SavingAccount> {
  const data = openAccountSchema.parse(input);
  const actor = await authorizeActor(actorId, PERMISSIONS.SAVINGS_OPEN);
  assertBranchAccess(actor, data.branchId);
  // getMember reloads the actor, requires savings.open, and refuses members in
  // branches the actor cannot reach.
  const member = await getMember(data.memberId, actorId, PERMISSIONS.SAVINGS_OPEN);

  let lastDuplicate: DuplicateAccountNoError | undefined;
  for (let attempt = 0; attempt < MAX_ACCOUNT_OPEN_ATTEMPTS; attempt += 1) {
    try {
      return await openAccountAttempt(data, actor, member);
    } catch (error) {
      if (!(error instanceof DuplicateAccountNoError)) {
        throw error;
      }
      lastDuplicate = error;
    }
  }
  throw lastDuplicate ?? new Error('Saving account could not be opened');
}

/** One transactional attempt; a duplicate number rolls the whole attempt back. */
async function openAccountAttempt(
  data: OpenAccountInput,
  actor: User,
  member: Member,
): Promise<SavingAccount> {
  return db.transaction(async (tx) => {
    const [branch] = await tx
      .select({ id: branches.id, code: branches.code })
      .from(branches)
      .where(eq(branches.id, data.branchId))
      .limit(1);
    if (!branch) {
      throw new Error(`Branch not found: ${data.branchId}`);
    }
    if (member.branchId !== data.branchId) {
      throw new ForbiddenError(`Member is not in branch: ${data.branchId}`);
    }
    const [scheme] = await tx
      .select({ id: savingSchemes.id, branchId: savingSchemes.branchId })
      .from(savingSchemes)
      .where(eq(savingSchemes.id, data.schemeId))
      .limit(1);
    if (!scheme) {
      throw new Error(`Saving scheme not found: ${data.schemeId}`);
    }
    assertBranchAccess(actor, scheme.branchId);
    if (scheme.branchId !== data.branchId) {
      throw new ForbiddenError(`Saving scheme is not in branch: ${data.branchId}`);
    }

    const accountNo = await nextAccountNo(tx, data.branchId, branch.code);
    let created: SavingAccount | undefined;
    try {
      [created] = await tx
        .insert(savingAccounts)
        .values({
          branchId: data.branchId,
          memberId: data.memberId,
          schemeId: data.schemeId,
          accountNo,
          status: 'active',
          balancePaise: 0n,
          openedOn: new Date().toISOString().slice(0, 10),
        })
        .returning();
    } catch (error) {
      if (isUniqueViolation(error)) {
        // Backstop for a concurrent open that took the same sequence number.
        throw new DuplicateAccountNoError(accountNo);
      }
      throw error;
    }
    if (!created) {
      throw new Error('Saving account insert did not return a row');
    }

    await appendAudit(
      {
        actorId: actor.id,
        branchId: created.branchId,
        action: 'saving_account.open',
        entityType: 'saving_account',
        entityId: created.id,
        before: null,
        after: {
          accountNo: created.accountNo,
          branchId: created.branchId,
          memberId: created.memberId,
          schemeId: created.schemeId,
          // JSONB cannot serialize a bigint; the ledger uses the same string form.
          balancePaise: created.balancePaise.toString(),
          openedOn: created.openedOn,
        },
      },
      tx,
    );
    return created;
  });
}

/** Read-only, branch-scoped, paginated account list. */
export async function listAccounts(
  query: ListAccountsQuery,
  actorId: string,
): Promise<{ rows: SavingAccount[]; total: number }> {
  const actor = await authorizeActor(actorId, PERMISSIONS.SAVINGS_VIEW);
  const scope = scopedBranchIds(actor);
  const filters: SQL[] = [];
  if (query.memberId) {
    const member = await getMember(query.memberId, actorId, PERMISSIONS.SAVINGS_VIEW);
    filters.push(eq(savingAccounts.memberId, member.id));
  } else if (scope?.length === 0) {
    return { rows: [], total: 0 };
  }
  if (scope) {
    filters.push(inArray(savingAccounts.branchId, scope));
  }
  const where = filters.length ? and(...filters) : undefined;
  const page = Number.isInteger(query.page) && query.page > 0 ? query.page : 1;

  const [{ value: total }] = await db
    .select({ value: count() })
    .from(savingAccounts)
    .where(where);
  const rows = await db
    .select()
    .from(savingAccounts)
    .where(where)
    .orderBy(asc(savingAccounts.accountNo))
    .limit(SAVINGS_ACCOUNTS_PER_PAGE)
    .offset((page - 1) * SAVINGS_ACCOUNTS_PER_PAGE);
  return { rows, total: Number(total) };
}

/** Read one account, refusing records in branches outside the actor's scope. */
export async function getAccount(id: string, actorId: string): Promise<SavingAccount> {
  const actor = await authorizeActor(actorId, PERMISSIONS.SAVINGS_VIEW);
  const [account] = await db
    .select()
    .from(savingAccounts)
    .where(eq(savingAccounts.id, id))
    .limit(1);
  if (!account) {
    throw new Error(`Saving account not found: ${id}`);
  }
  assertBranchAccess(actor, account.branchId);
  return account;
}

const LIKE_ESCAPE = /[\\%_]/g;

function likePattern(search: string): string {
  return `%${search.replace(LIKE_ESCAPE, '\\$&')}%`;
}

export type EligibleMember = { id: string; name: string; memberNo: string };

/**
 * Branch-scoped, searchable, paginated members for the account-opening picker.
 * Deliberately requires only `savings.open`, not `member.view`, and returns no
 * KYC or other member fields.
 */
export async function listEligibleMembers(
  query: { search?: string; page: number },
  actorId: string,
): Promise<{ rows: EligibleMember[]; total: number }> {
  const actor = await authorizeActor(actorId, PERMISSIONS.SAVINGS_OPEN);
  const scope = scopedBranchIds(actor);
  if (scope?.length === 0) {
    return { rows: [], total: 0 };
  }
  const filters: SQL[] = [];
  if (scope) {
    filters.push(inArray(members.branchId, scope));
  }
  const search = query.search?.trim();
  if (search) {
    const pattern = likePattern(search);
    const match = or(ilike(members.name, pattern), ilike(members.memberNo, pattern));
    if (match) {
      filters.push(match);
    }
  }
  const where = filters.length ? and(...filters) : undefined;
  const page = Number.isInteger(query.page) && query.page > 0 ? query.page : 1;

  const [{ value: total }] = await db
    .select({ value: count() })
    .from(members)
    .where(where);
  const rows = await db
    .select({ id: members.id, name: members.name, memberNo: members.memberNo })
    .from(members)
    .where(where)
    .orderBy(asc(members.memberNo))
    .limit(ELIGIBLE_MEMBERS_PER_PAGE)
    .offset((page - 1) * ELIGIBLE_MEMBERS_PER_PAGE);
  return { rows, total: Number(total) };
}
