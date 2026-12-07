import { and, eq } from 'drizzle-orm';
import { db, importBatches, users, type Db, type User } from '../../db';
import { appendAudit } from '../audit';
import { createMember, type CreateMemberInput } from '../members/service';
import { memberSchema } from '../members/schema';
import {
  assertBranchAccess,
  ForbiddenError,
  hasPermission,
  refreshAccess,
} from '../rbac/guards';
import { PERMISSIONS } from '../rbac/permissions';
import { assertTxAccess } from '../rbac/tx-access';

export type ImportRow = Record<string, string>;
export type ImportError = { row: number; field: string; message: string };
export type DryRunReport = { valid: number; errors: ImportError[] };

export class ImportValidationError extends Error {
  readonly errors: ImportError[];

  constructor(errors: ImportError[]) {
    super(`Import validation failed with ${errors.length} error(s)`);
    this.name = 'ImportValidationError';
    this.errors = errors;
  }
}

/** Headers are matched after trimming, so an exported spreadsheet stays usable. */
function cell(row: ImportRow, field: string): string {
  const key = Object.keys(row).find((candidate) => candidate.trim() === field);
  return key === undefined ? '' : String(row[key] ?? '').trim();
}

function parseBoolean(value: string): boolean {
  return /^(true|yes|1)$/i.test(value);
}

const BOOLEAN_VALUES = new Set(['true', 'false', 'yes', 'no', '1', '0']);

/**
 * CSV carries strings; convert the few fields whose schema expects another
 * type before handing the record to the same validator the member form uses.
 * Blank optional fields stay blank so the schema's preprocessors can turn
 * them into SQL NULL. The enum defaults mirror `createMember`.
 */
function toMemberInput(row: ImportRow): CreateMemberInput {
  return {
    memberNo: cell(row, 'memberNo'),
    branchId: cell(row, 'branchId'),
    groupId: cell(row, 'groupId') || undefined,
    name: cell(row, 'name'),
    guardianName: cell(row, 'guardianName') || undefined,
    seniorCitizen: parseBoolean(cell(row, 'seniorCitizen')),
    enrollDate: cell(row, 'enrollDate'),
    aadhaarOrGst: cell(row, 'aadhaarOrGst') || undefined,
    pan: cell(row, 'pan') || undefined,
    kycStatus: (cell(row, 'kycStatus') || 'pending') as CreateMemberInput['kycStatus'],
    mobile: cell(row, 'mobile'),
    status: (cell(row, 'status') || 'active') as CreateMemberInput['status'],
  };
}

/**
 * Offline validation: every row is checked and every problem is reported with
 * a 1-based data-row number (the header is not counted). Rows are never
 * silently dropped; a caller may only commit when `errors` is empty.
 */
export async function dryRunImport(rows: ImportRow[]): Promise<DryRunReport> {
  const errors: ImportError[] = [];
  let valid = 0;
  let batchBranchId: string | undefined;

  for (const [index, row] of rows.entries()) {
    const rowNumber = index + 1;
    let rowHasError = false;
    const seniorCitizen = cell(row, 'seniorCitizen');
    if (seniorCitizen !== '' && !BOOLEAN_VALUES.has(seniorCitizen.toLowerCase())) {
      errors.push({
        row: rowNumber,
        field: 'seniorCitizen',
        message: 'Use true or false',
      });
      rowHasError = true;
    }

    const parsed = memberSchema.safeParse(toMemberInput(row));
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        errors.push({
          row: rowNumber,
          field: String(issue.path[0] ?? 'row'),
          message: issue.message,
        });
      }
      rowHasError = true;
    } else {
      // A batch has one branch id for its audit entry and reconciliation total.
      if (batchBranchId === undefined) {
        batchBranchId = parsed.data.branchId;
      } else if (parsed.data.branchId !== batchBranchId) {
        errors.push({
          row: rowNumber,
          field: 'branchId',
          message: 'All rows must belong to one branch',
        });
        rowHasError = true;
      }
    }
    if (!rowHasError) {
      valid += 1;
    }
  }
  return { valid, errors };
}

/**
 * Re-read the actor on every call: the id is supplied by a caller, so a
 * browser-provided identity must not inherit cached grants or branch scopes.
 */
async function authorizeImporter(actorId: string): Promise<User> {
  const [actor] = await db
    .select()
    .from(users)
    .where(and(eq(users.id, actorId), eq(users.isActive, true)))
    .limit(1);
  if (!actor) {
    throw new ForbiddenError('Unknown or inactive actor');
  }
  await refreshAccess(actor);
  for (const permission of [PERMISSIONS.IMPORT_RUN, PERMISSIONS.MEMBER_CREATE]) {
    if (!hasPermission(actor, permission)) {
      throw new ForbiddenError(`Missing permission: ${permission}`);
    }
  }
  return actor;
}

/**
 * Validate first, authorize server-side, then write everything in one
 * transaction. `createMember` joins the same transaction so its audit row and
 * the batch audit row commit or roll back together.
 */
export async function commitImport(
  rows: ImportRow[],
  actorId: string,
  fileName?: string,
): Promise<{ imported: number; batchId: string }> {
  const report = await dryRunImport(rows);
  if (report.errors.length > 0) {
    throw new ImportValidationError(report.errors);
  }
  if (report.valid === 0) {
    throw new ImportValidationError([
      { row: 0, field: 'rows', message: 'No rows to import' },
    ]);
  }

  const actor = await authorizeImporter(actorId);
  for (const row of rows) {
    assertBranchAccess(actor, cell(row, 'branchId'));
  }
  const branchId = cell(rows[0]!, 'branchId');

  return db.transaction(async (tx: Db) => {
    // Re-read both grants through the transaction: a revocation between the
    // refresh above and this batch must still stop every row.
    await assertTxAccess(tx, actor.id, PERMISSIONS.IMPORT_RUN, branchId);
    await assertTxAccess(tx, actor.id, PERMISSIONS.MEMBER_CREATE, branchId);
    let imported = 0;
    for (const row of rows) {
      // Join the batch transaction: the member, its audit entry and the batch
      // record must commit or roll back together. The actor is passed through
      // because it was authorized above (both grants) for this whole batch.
      await createMember(toMemberInput(row), actor.id, { database: tx, actor });
      imported += 1;
    }

    const [batch] = await tx
      .insert(importBatches)
      .values({
        branchId,
        fileName: fileName ?? null,
        rowCount: rows.length,
        importedCount: imported,
        errorCount: 0,
        status: 'completed',
        createdBy: actor.id,
      })
      .returning();
    if (!batch) {
      throw new Error('Import batch insert did not return a row');
    }
    await appendAudit(
      {
        actorId: actor.id,
        branchId: batch.branchId,
        action: 'import.commit',
        entityType: 'importBatch',
        entityId: batch.id,
        before: null,
        after: {
          branchId: batch.branchId,
          fileName: batch.fileName,
          rowCount: batch.rowCount,
          importedCount: batch.importedCount,
          status: batch.status,
        },
      },
      tx,
    );
    return { imported, batchId: batch.id };
  });
}
