import { and, asc, count, eq, ilike, inArray, or, type SQL } from 'drizzle-orm';
import {
  branches,
  db,
  groups,
  members,
  users,
  type Db,
  type User,
} from '../../db';
import { appendAudit } from '../audit';
import { formatMemberNo } from '../ids';
import {
  assertBranchAccess,
  ForbiddenError,
  hasPermission,
  refreshAccess,
  scopedBranches,
} from '../rbac/guards';
import { PERMISSIONS, type Permission } from '../rbac/permissions';
import {
  createMemberSchema,
  updateMemberSchema,
  type CreateMemberInput,
  type UpdateMemberInput,
} from './schema';

export type Member = typeof members.$inferSelect;
export {
  createMemberSchema,
  memberSchema,
  updateMemberSchema,
} from './schema';
export type { CreateMemberInput, MemberInput, UpdateMemberInput } from './schema';

/** Matches the demo's "Showing 1–30 of 50 members" page size. */
export const MEMBERS_PER_PAGE = 30;

export class DuplicateMemberNoError extends Error {
  constructor(memberNo: string) {
    super(`Member number already exists: ${memberNo}`);
    this.name = 'DuplicateMemberNoError';
  }
}

/**
 * Reload the actor from the database on every call. The actor id comes from a
 * caller, so a browser-supplied identity cannot inherit a cached privilege or
 * a stale branch scope.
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

/** `undefined` means unrestricted (admin); an empty array sees nothing. */
function scopedBranchIds(actor: User): string[] | undefined {
  const scope = scopedBranches(actor);
  return scope.includes('*') ? undefined : scope;
}

async function assertBranchExists(
  tx: typeof db,
  branchId: string,
): Promise<{ id: string; code: string }> {
  const [branch] = await tx
    .select({ id: branches.id, code: branches.code })
    .from(branches)
    .where(eq(branches.id, branchId))
    .limit(1);
  if (!branch) {
    throw new Error(`Branch not found: ${branchId}`);
  }
  return branch;
}

async function assertGroupInBranch(
  tx: typeof db,
  groupId: string,
  branchId: string,
): Promise<void> {
  const [group] = await tx
    .select({ id: groups.id })
    .from(groups)
    .where(and(eq(groups.id, groupId), eq(groups.branchId, branchId)))
    .limit(1);
  if (!group) {
    throw new Error(`Group not found in branch: ${groupId}`);
  }
}

/** Allocate the next sequence for this branch using its code as the prefix. */
async function nextMemberNo(
  tx: typeof db,
  branchId: string,
  branchCode: string,
): Promise<string> {
  const existing = await tx
    .select({ memberNo: members.memberNo })
    .from(members)
    .where(eq(members.branchId, branchId));
  const prefix = `${branchCode}-`;
  let last = 0;
  for (const row of existing) {
    if (!row.memberNo.startsWith(prefix)) {
      continue;
    }
    const suffix = row.memberNo.slice(prefix.length);
    if (/^\d+$/.test(suffix)) {
      last = Math.max(last, Number(suffix));
    }
  }
  return formatMemberNo(branchCode, last + 1);
}

/**
 * Audit snapshots record whether KYC is on file, never its plaintext. Raw
 * ciphertext is also omitted: the audit trail must not become a second copy
 * of sensitive identifiers.
 */
function auditSnapshot(member: Member) {
  return {
    memberNo: member.memberNo,
    branchId: member.branchId,
    groupId: member.groupId,
    name: member.name,
    guardianName: member.guardianName,
    seniorCitizen: member.seniorCitizen,
    enrollDate: member.enrollDate,
    kycStatus: member.kycStatus,
    mobile: member.mobile,
    status: member.status,
    hasAadhaarOrGst: Boolean(member.aadhaarOrGst),
    hasPan: Boolean(member.pan),
  };
}

const LIKE_ESCAPE = /[\\%_]/g;

function likePattern(search: string): string {
  return `%${search.replace(LIKE_ESCAPE, '\\$&')}%`;
}

export type ListMembersQuery = {
  search?: string;
  branchId?: string;
  page: number;
};

/** Branch-scoped, searchable, paginated member list. */
export async function listMembers(
  query: ListMembersQuery,
  actorId: string,
): Promise<{ rows: Member[]; total: number }> {
  const actor = await authorizeActor(actorId, PERMISSIONS.MEMBER_VIEW);
  const scope = scopedBranchIds(actor);
  const requestedBranch = query.branchId?.trim() || undefined;
  if (requestedBranch) {
    assertBranchAccess(actor, requestedBranch);
  } else if (scope && scope.length === 0) {
    return { rows: [], total: 0 };
  }

  const filters: SQL[] = [];
  if (requestedBranch) {
    filters.push(eq(members.branchId, requestedBranch));
  } else if (scope) {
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
    .select()
    .from(members)
    .where(where)
    .orderBy(asc(members.memberNo))
    .limit(MEMBERS_PER_PAGE)
    .offset((page - 1) * MEMBERS_PER_PAGE);
  return { rows, total: Number(total) };
}

/** Read one member, refusing records in branches outside the actor's scope. */
export async function getMember(
  id: string,
  actorId: string,
  permission: Permission = PERMISSIONS.MEMBER_VIEW,
): Promise<Member> {
  const actor = await authorizeActor(actorId, permission);
  const [member] = await db.select().from(members).where(eq(members.id, id)).limit(1);
  if (!member) {
    throw new Error(`Member not found: ${id}`);
  }
  assertBranchAccess(actor, member.branchId);
  return member;
}

export type CreateMemberOptions = {
  /**
   * Join a caller's transaction so a multi-row import commits the members,
   * their audit entries and the batch record atomically.
   */
  database?: Db;
  /** Pre-authorized actor, used when the caller already checked its grants. */
  actor?: User;
};

export async function createMember(
  input: CreateMemberInput,
  actorId: string,
  options: CreateMemberOptions = {},
): Promise<Member> {
  const database = options.database ?? db;
  const actor = options.actor ?? (await authorizeActor(actorId, PERMISSIONS.MEMBER_CREATE));
  const data = createMemberSchema.parse(input);
  assertBranchAccess(actor, data.branchId);

  return database.transaction(async (tx) => {
    const branch = await assertBranchExists(tx, data.branchId);
    if (data.groupId) {
      await assertGroupInBranch(tx, data.groupId, data.branchId);
    }
    const memberNo = data.memberNo ?? (await nextMemberNo(tx, data.branchId, branch.code));
    const [duplicate] = await tx
      .select({ id: members.id })
      .from(members)
      .where(and(eq(members.branchId, data.branchId), eq(members.memberNo, memberNo)))
      .limit(1);
    if (duplicate) {
      throw new DuplicateMemberNoError(memberNo);
    }

    const [created] = await tx
      .insert(members)
      .values({
        branchId: data.branchId,
        memberNo,
        groupId: data.groupId ?? null,
        name: data.name,
        guardianName: data.guardianName ?? null,
        seniorCitizen: data.seniorCitizen ?? false,
        enrollDate: data.enrollDate,
        aadhaarOrGst: data.aadhaarOrGst ?? null,
        pan: data.pan ?? null,
        kycStatus: data.kycStatus ?? 'pending',
        mobile: data.mobile,
        status: data.status ?? 'active',
      })
      .returning();
    if (!created) {
      throw new Error('Member insert did not return a row');
    }
    await appendAudit(
      {
        actorId: actor.id,
        branchId: created.branchId,
        action: 'member.create',
        entityType: 'member',
        entityId: created.id,
        before: null,
        after: auditSnapshot(created),
      },
      tx,
    );
    return created;
  });
}

export async function updateMember(
  id: string,
  input: UpdateMemberInput,
  actorId: string,
): Promise<Member> {
  const actor = await authorizeActor(actorId, PERMISSIONS.MEMBER_EDIT);
  const patch = updateMemberSchema.parse(input);

  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(members).where(eq(members.id, id)).limit(1);
    if (!existing) {
      throw new Error(`Member not found: ${id}`);
    }
    assertBranchAccess(actor, existing.branchId);
    const targetBranchId = patch.branchId ?? existing.branchId;
    assertBranchAccess(actor, targetBranchId);
    await assertBranchExists(tx, targetBranchId);
    if (patch.groupId) {
      await assertGroupInBranch(tx, patch.groupId, targetBranchId);
    }

    const memberNo = patch.memberNo ?? existing.memberNo;
    const [duplicate] = await tx
      .select({ id: members.id })
      .from(members)
      .where(and(eq(members.branchId, targetBranchId), eq(members.memberNo, memberNo)))
      .limit(1);
    if (duplicate && duplicate.id !== id) {
      throw new DuplicateMemberNoError(memberNo);
    }

    const changes: Partial<typeof members.$inferInsert> = { updatedAt: new Date() };
    if (patch.memberNo !== undefined) changes.memberNo = patch.memberNo;
    if (patch.branchId !== undefined) changes.branchId = patch.branchId;
    if (patch.groupId !== undefined) changes.groupId = patch.groupId ?? null;
    if (patch.name !== undefined) changes.name = patch.name;
    if (patch.guardianName !== undefined) changes.guardianName = patch.guardianName ?? null;
    if (patch.seniorCitizen !== undefined) changes.seniorCitizen = patch.seniorCitizen;
    if (patch.enrollDate !== undefined) changes.enrollDate = patch.enrollDate;
    if (patch.aadhaarOrGst !== undefined) changes.aadhaarOrGst = patch.aadhaarOrGst ?? null;
    if (patch.pan !== undefined) changes.pan = patch.pan ?? null;
    if (patch.kycStatus !== undefined) changes.kycStatus = patch.kycStatus;
    if (patch.mobile !== undefined) changes.mobile = patch.mobile;
    if (patch.status !== undefined) changes.status = patch.status;

    const [updated] = await tx
      .update(members)
      .set(changes)
      .where(eq(members.id, id))
      .returning();
    if (!updated) {
      throw new Error(`Member update did not return a row: ${id}`);
    }
    await appendAudit(
      {
        actorId: actor.id,
        branchId: updated.branchId,
        action: 'member.update',
        entityType: 'member',
        entityId: updated.id,
        before: auditSnapshot(existing),
        after: auditSnapshot(updated),
      },
      tx,
    );
    return updated;
  });
}

/** Branch options for member forms and filters, limited to the actor's scope. */
export async function listMemberBranches(
  actorId: string,
  permission: Permission = PERMISSIONS.MEMBER_VIEW,
): Promise<{ id: string; code: string; name: string }[]> {
  const actor = await authorizeActor(actorId, permission);
  const scope = scopedBranchIds(actor);
  return db
    .select({ id: branches.id, code: branches.code, name: branches.name })
    .from(branches)
    .where(scope ? inArray(branches.id, scope) : undefined)
    .orderBy(asc(branches.code));
}

/** Group options for member forms, limited to the actor's scope. */
export async function listMemberGroups(
  actorId: string,
  permission: Permission = PERMISSIONS.MEMBER_VIEW,
): Promise<{ id: string; branchId: string; code: string | null; name: string }[]> {
  const actor = await authorizeActor(actorId, permission);
  const scope = scopedBranchIds(actor);
  return db
    .select({
      id: groups.id,
      branchId: groups.branchId,
      code: groups.code,
      name: groups.name,
    })
    .from(groups)
    .where(scope ? inArray(groups.branchId, scope) : undefined)
    .orderBy(asc(groups.name));
}
