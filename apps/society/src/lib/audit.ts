import { and, count, desc, eq, gte, inArray, lte, type SQL } from 'drizzle-orm';
import { db, getDb, type Db } from '../db/client';
import { auditLogs, users, type User } from '../db/schema';
import { ForbiddenError, hasPermission, refreshAccess, scopedBranches } from './rbac/guards';
import { PERMISSIONS } from './rbac/permissions';
import { decryptPii } from './pii';

export { encryptPii, decryptPii } from './pii';

export type AuditLog = typeof auditLogs.$inferSelect;

/** Fixed page size for the audit viewer, matching the member list. */
export const AUDIT_LOGS_PER_PAGE = 30;

export type ListAuditQuery = {
  actorId?: string;
  entityType?: string;
  from?: Date;
  to?: Date;
  page: number;
};

export interface AuditInput {
  actorId: string;
  branchId: string;
  action: string;
  entityType: string;
  entityId: string;
  before: unknown;
  after: unknown;
}

export interface PiiDecryptInput {
  /** Raw ciphertext read from an encrypted column. */
  value: string;
  actorId: string;
  branchId: string;
  entityType: string;
  entityId: string;
  /** Column name only; the plaintext is never written to the audit log. */
  field: string;
}

/** Write exactly one audit row, optionally inside an existing transaction. */
export async function appendAudit(input: AuditInput, tx?: Db): Promise<void> {
  const database = tx ?? getDb();
  await database.insert(auditLogs).values({
    actorId: input.actorId,
    branchId: input.branchId,
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId,
    before: input.before,
    after: input.after,
  });
}

/**
 * The only supported way to read plaintext KYC: log who accessed which field
 * first, then decrypt. A failed audit write never returns plaintext; a failed
 * decryption still leaves an access record.
 */
export async function decryptPiiWithAudit(
  input: PiiDecryptInput,
  tx?: Db,
): Promise<string> {
  await appendAudit(
    {
      actorId: input.actorId,
      branchId: input.branchId,
      action: 'pii.decrypt',
      entityType: input.entityType,
      entityId: input.entityId,
      before: null,
      after: { field: input.field },
    },
    tx,
  );
  return decryptPii(input.value);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Reload the actor on every call: the id comes from a caller, so it must not
 * inherit a cached permission or a stale branch scope.
 */
async function authorizeAuditReader(actorId: string): Promise<User> {
  const [actor] = await db
    .select()
    .from(users)
    .where(and(eq(users.id, actorId), eq(users.isActive, true)))
    .limit(1);
  if (!actor) {
    throw new ForbiddenError('Unknown or inactive actor');
  }
  await refreshAccess(actor);
  if (!hasPermission(actor, PERMISSIONS.AUDIT_VIEW)) {
    throw new ForbiddenError(`Missing permission: ${PERMISSIONS.AUDIT_VIEW}`);
  }
  return actor;
}

/**
 * Read-only, branch-scoped view of the append-only trail. Filters are
 * combined with AND; `total` is the full filtered count, not the page size.
 */
export async function listAudit(
  query: ListAuditQuery,
  actorId: string,
): Promise<{ rows: AuditLog[]; total: number }> {
  const actor = await authorizeAuditReader(actorId);
  const scope = scopedBranches(actor);
  const filters: SQL[] = [];
  if (!scope.includes('*')) {
    if (scope.length === 0) {
      return { rows: [], total: 0 };
    }
    filters.push(inArray(auditLogs.branchId, scope));
  }

  if (query.actorId) {
    // An invalid id cannot match a uuid column; return nothing instead of
    // letting a malformed search parameter fail the whole request.
    if (!UUID.test(query.actorId)) {
      return { rows: [], total: 0 };
    }
    filters.push(eq(auditLogs.actorId, query.actorId));
  }
  if (query.entityType) {
    filters.push(eq(auditLogs.entityType, query.entityType));
  }
  if (query.from) {
    filters.push(gte(auditLogs.createdAt, query.from));
  }
  if (query.to) {
    filters.push(lte(auditLogs.createdAt, query.to));
  }

  const where = filters.length ? and(...filters) : undefined;
  const page = Number.isInteger(query.page) && query.page > 0 ? query.page : 1;
  const [{ value: total }] = await db
    .select({ value: count() })
    .from(auditLogs)
    .where(where);
  const rows = await db
    .select()
    .from(auditLogs)
    .where(where)
    // id breaks ties when two entries share a timestamp.
    .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
    .limit(AUDIT_LOGS_PER_PAGE)
    .offset((page - 1) * AUDIT_LOGS_PER_PAGE);
  return { rows, total: Number(total) };
}
