import { getDb, type Db } from '../db/client';
import { auditLogs } from '../db/schema';
import { decryptPii } from './pii';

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
