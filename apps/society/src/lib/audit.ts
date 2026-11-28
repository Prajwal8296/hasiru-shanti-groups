import { getDb, type Db } from '../db/client';
import { auditLogs } from '../db/schema';

export { encryptPii, decryptPii } from './pii';

export interface AuditInput {
  actorId: string;
  branchId: string;
  action: string;
  entityType: string;
  entityId: string;
  before: unknown;
  after: unknown;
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
