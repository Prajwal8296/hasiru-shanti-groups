import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  auditLogs,
  branches,
  db,
  importBatches,
  members,
  permissions,
  rolePermissions,
  roles,
  society,
  userBranches,
  users,
} from '../../src/db';
import { CsvParseError, parseCsv } from '../../src/lib/import/csv';
import {
  commitImport,
  dryRunImport,
  ImportValidationError,
} from '../../src/lib/import/dry-run';
import { ForbiddenError, invalidatePermissionCache } from '../../src/lib/rbac/guards';
import { PERMISSIONS } from '../../src/lib/rbac/permissions';
import { assertTxAccess } from '../../src/lib/rbac/tx-access';
import { createTestDb } from '../helpers/db';

const HEADERS =
  'memberNo,branchId,groupId,name,guardianName,seniorCitizen,enrollDate,aadhaarOrGst,pan,kycStatus,mobile,status';

/** Spy on the transaction-local authorization seam; the real guard is default. */
vi.mock('../../src/lib/rbac/tx-access', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/lib/rbac/tx-access')>();
  return { ...actual, assertTxAccess: vi.fn(actual.assertTxAccess) };
});

let closeDb: () => Promise<void>;
let karnataka: string;
let maharashtra: string;

async function createRole(name: string, keys: readonly string[]): Promise<string> {
  const [role] = await db.insert(roles).values({ name }).returning();
  for (const key of keys) {
    let [permission] = await db
      .select()
      .from(permissions)
      .where(eq(permissions.key, key))
      .limit(1);
    if (!permission) {
      [permission] = await db.insert(permissions).values({ key }).returning();
    }
    await db
      .insert(rolePermissions)
      .values({ roleId: role!.id, permissionId: permission!.id })
      .onConflictDoNothing();
  }
  return role!.id;
}

async function createActor(roleId: string, branchIds: string[] = []): Promise<string> {
  const [actor] = await db
    .insert(users)
    .values({
      email: `${randomUUID()}@example.test`,
      passwordHash: 'not-used-in-this-suite',
      name: 'Import Operator',
      roleId,
    })
    .returning();
  for (const branchId of branchIds) {
    await db.insert(userBranches).values({ userId: actor!.id, branchId }).onConflictDoNothing();
  }
  return actor!.id;
}

async function createImporter(branchIds: string[] = [karnataka]): Promise<string> {
  return createActor(
    await createRole('importer', [
      PERMISSIONS.IMPORT_RUN,
      PERMISSIONS.MEMBER_CREATE,
      PERMISSIONS.MEMBER_VIEW,
    ]),
    branchIds,
  );
}

function csvRow(
  branchId: string,
  memberNo: string,
  pan = 'ABCDE1234F',
  name = 'Anita Rao',
): string {
  return `${memberNo},${branchId},,${name},,false,2026-01-15,,${pan},pending,9876543210,active`;
}

async function csv(memberNo: string, branchId = karnataka, pan = 'ABCDE1234F') {
  return parseCsv(`${HEADERS}\n${csvRow(branchId, memberNo, pan)}\n`);
}

beforeEach(async () => {
  const test = await createTestDb();
  closeDb = test.close;
  invalidatePermissionCache();
  const [tenant] = await db.insert(society).values({ name: 'Test Society' }).returning();
  const [ka] = await db
    .insert(branches)
    .values({ societyId: tenant!.id, code: 'KA', name: 'Karnataka' })
    .returning();
  const [mh] = await db
    .insert(branches)
    .values({ societyId: tenant!.id, code: 'MH', name: 'Maharashtra' })
    .returning();
  karnataka = ka!.id;
  maharashtra = mh!.id;
});

afterEach(async () => {
  invalidatePermissionCache();
  await closeDb();
});

describe('parseCsv', () => {
  it('parses a BOM, CRLF line endings, quoted commas and escaped quotes', async () => {
    const text =
      `\uFEFF${HEADERS}\r\n` +
      `KA-000001,${karnataka},,"Rao, Anita","Lakshmi ""Lata"" Rao",false,2026-01-15,,ABCDE1234F,pending,9876543210,active\r\n`;
    const rows = await parseCsv(text);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      memberNo: 'KA-000001',
      branchId: karnataka,
      name: 'Rao, Anita',
      guardianName: 'Lakshmi "Lata" Rao',
      pan: 'ABCDE1234F',
    });
  });

  it('rejects ragged rows and unterminated quotes', async () => {
    await expect(parseCsv('memberNo,branchId\nKA-000001')).rejects.toBeInstanceOf(CsvParseError);
    await expect(parseCsv('memberNo,name\n"KA-000001,Anita')).rejects.toBeInstanceOf(
      CsvParseError,
    );
  });
});

describe('dryRunImport', () => {
  it('reports an invalid PAN with its row and field instead of skipping it', async () => {
    const rows = await parseCsv(
      `${HEADERS}\n${csvRow(karnataka, 'KA-000001')}\n${csvRow(karnataka, 'KA-000002', 'bad-pan')}\n`,
    );
    const report = await dryRunImport(rows);
    expect(report.valid).toBe(1);
    expect(report.errors).toEqual([
      { row: 2, field: 'pan', message: 'Invalid PAN format' },
    ]);
  });

  it('reports every problem in a row instead of stopping at the first', async () => {
    const rows = await parseCsv(
      `${HEADERS}\n${csvRow(karnataka, 'KA-000001', 'bad-pan').replace(',false,', ',maybe,')}\n`,
    );
    const report = await dryRunImport(rows);
    expect(report.valid).toBe(0);
    expect(report.errors).toEqual([
      { row: 1, field: 'seniorCitizen', message: 'Use true or false' },
      { row: 1, field: 'pan', message: 'Invalid PAN format' },
    ]);
  });

  it('reports mixed branches so a batch has one unambiguous branch', async () => {
    const rows = await parseCsv(
      `${HEADERS}\n${csvRow(karnataka, 'KA-000001')}\n${csvRow(maharashtra, 'MH-000001')}\n`,
    );
    const report = await dryRunImport(rows);
    expect(report.valid).toBe(1);
    expect(report.errors).toEqual([
      { row: 2, field: 'branchId', message: 'All rows must belong to one branch' },
    ]);
  });
});

describe('commitImport', () => {
  it('refuses to write anything when the dry run reports errors', async () => {
    const actorId = await createImporter();
    const rows = await parseCsv(
      `${HEADERS}\n${csvRow(karnataka, 'KA-000001', 'not-a-pan')}\n`,
    );

    await expect(commitImport(rows, actorId)).rejects.toBeInstanceOf(ImportValidationError);
    expect(await db.select().from(members)).toHaveLength(0);
    expect(await db.select().from(importBatches)).toHaveLength(0);
    expect(await db.select().from(auditLogs)).toHaveLength(0);
  });

  it('imports valid rows and writes an audited import batch', async () => {
    const actorId = await createImporter();
    const rows = await parseCsv(
      `${HEADERS}\n${csvRow(karnataka, 'KA-000001')}\n${csvRow(karnataka, 'KA-000002', 'FGHIJ5678K')}\n`,
    );

    const result = await commitImport(rows, actorId, 'members.csv');
    expect(result.imported).toBe(2);

    const [batch] = await db.select().from(importBatches);
    expect(batch).toMatchObject({
      id: result.batchId,
      branchId: karnataka,
      fileName: 'members.csv',
      rowCount: 2,
      importedCount: 2,
      errorCount: 0,
      status: 'completed',
      createdBy: actorId,
    });

    const logs = await db.select().from(auditLogs);
    expect(logs.map((log) => log.action)).toEqual([
      'member.create',
      'member.create',
      'import.commit',
    ]);
    expect(logs.every((log) => log.branchId === karnataka)).toBe(true);
    expect(logs.find((log) => log.action === 'import.commit')).toMatchObject({
      actorId,
      entityType: 'importBatch',
      entityId: result.batchId,
    });
    expect(JSON.stringify(logs)).not.toContain('ABCDE1234F');

    const imported = await db.select().from(members);
    expect(imported.map((member) => member.memberNo)).toEqual(['KA-000001', 'KA-000002']);
    expect(imported[0]!.pan).not.toBe('ABCDE1234F');
  });

  it('re-checks the importer grants from transaction-local rows before writing', async () => {
    const actorId = await createImporter();
    const rows = await parseCsv(`${HEADERS}\n${csvRow(karnataka, 'KA-000001')}\n`);
    vi.mocked(assertTxAccess).mockRejectedValueOnce(new ForbiddenError('revoked'));

    await expect(commitImport(rows, actorId)).rejects.toBeInstanceOf(ForbiddenError);
    expect(await db.select().from(members)).toHaveLength(0);
    expect(await db.select().from(importBatches)).toHaveLength(0);
  });

  it('refuses a branch outside the actor scope without writing anything', async () => {
    const actorId = await createImporter([karnataka]);
    const rows = await csv('MH-000001', maharashtra);

    await expect(commitImport(rows, actorId)).rejects.toBeInstanceOf(ForbiddenError);
    expect(await db.select().from(members)).toHaveLength(0);
    expect(await db.select().from(importBatches)).toHaveLength(0);
    expect(await db.select().from(auditLogs)).toHaveLength(0);
  });

  it('refuses an actor without import.run', async () => {
    const actorId = await createActor(
      await createRole('member-clerk', [PERMISSIONS.MEMBER_CREATE]),
      [karnataka],
    );
    const rows = await csv('KA-000001');

    await expect(commitImport(rows, actorId)).rejects.toBeInstanceOf(ForbiddenError);
    expect(await db.select().from(members)).toHaveLength(0);
  });

  it('refuses an importer that cannot create members', async () => {
    const actorId = await createActor(
      await createRole('import-only', [PERMISSIONS.IMPORT_RUN]),
      [karnataka],
    );
    const rows = await csv('KA-000001');

    await expect(commitImport(rows, actorId)).rejects.toBeInstanceOf(ForbiddenError);
    expect(await db.select().from(members)).toHaveLength(0);
    expect(await db.select().from(importBatches)).toHaveLength(0);
  });

  it('rolls the whole batch back when a later row cannot be created', async () => {
    const actorId = await createImporter();
    const rows = await parseCsv(
      `${HEADERS}\n${csvRow(karnataka, 'KA-000001')}\n${csvRow(karnataka, 'KA-000001')}\n`,
    );

    await expect(commitImport(rows, actorId)).rejects.toThrow(/already exists/i);
    expect(await db.select().from(members)).toHaveLength(0);
    expect(await db.select().from(importBatches)).toHaveLength(0);
    expect(await db.select().from(auditLogs)).toHaveLength(0);
  });
});
