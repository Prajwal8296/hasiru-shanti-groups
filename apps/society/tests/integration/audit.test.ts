import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  auditLogs,
  branches,
  db,
  permissions,
  rolePermissions,
  roles,
  society,
  userBranches,
  users,
} from '../../src/db';
import { appendAudit, AUDIT_LOGS_PER_PAGE, listAudit } from '../../src/lib/audit';
import { ForbiddenError, invalidatePermissionCache } from '../../src/lib/rbac/guards';
import { PERMISSIONS } from '../../src/lib/rbac/permissions';
import { createTestDb } from '../helpers/db';

let closeDb: () => Promise<void>;
let karnataka: string;
let maharashtra: string;
let adminId: string;
let auditorId: string;
let nonAuditorId: string;
let firstActorId: string;
let secondActorId: string;

const AUDIT = PERMISSIONS.AUDIT_VIEW;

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
      name: 'Test Actor',
      roleId,
    })
    .returning();
  for (const branchId of branchIds) {
    await db.insert(userBranches).values({ userId: actor!.id, branchId }).onConflictDoNothing();
  }
  return actor!.id;
}

type AuditFixture = {
  actorId: string;
  branchId: string;
  action?: string;
  entityType?: string;
  entityId?: string;
  before?: unknown;
  after?: unknown;
  createdAt: Date;
};

async function insertAudit(fixture: AuditFixture) {
  const [row] = await db
    .insert(auditLogs)
    .values({
      actorId: fixture.actorId,
      branchId: fixture.branchId,
      action: fixture.action ?? 'member.create',
      entityType: fixture.entityType ?? 'member',
      entityId: fixture.entityId ?? 'KA-000001',
      before: fixture.before ?? null,
      after: fixture.after ?? null,
      createdAt: fixture.createdAt,
    })
    .returning();
  return row!;
}

const at = (day: number, hour = 10) => new Date(Date.UTC(2026, 0, day, hour));

/** Drizzle wraps driver errors; the trigger message lives on the cause. */
async function expectAppendOnlyRejection(statement: string): Promise<void> {
  try {
    await db.execute(sql.raw(statement));
  } catch (error) {
    const cause = (error as Error).cause;
    expect(cause).toBeInstanceOf(Error);
    expect((cause as Error).message).toMatch(/append-only/i);
    return;
  }
  throw new Error(`Expected an append-only rejection for: ${statement}`);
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

  adminId = await createActor(await createRole('admin', [AUDIT]));
  auditorId = await createActor(await createRole('manager', [AUDIT]), [karnataka]);
  nonAuditorId = await createActor(await createRole('collector', []), [karnataka]);
  firstActorId = await createActor(await createRole('viewer', [AUDIT]), [karnataka]);
  secondActorId = await createActor(await createRole('accountant', [AUDIT]), [maharashtra]);
});

afterEach(async () => {
  invalidatePermissionCache();
  await closeDb();
});

describe('append-only audit trail', () => {
  it('appends a new row on every call without changing an earlier row', async () => {
    const base = {
      actorId: auditorId,
      branchId: karnataka,
      entityType: 'member',
      entityId: 'KA-000001',
    };
    await appendAudit({ ...base, action: 'member.create', before: null, after: { version: 1 } });
    const [original] = await db.select().from(auditLogs);

    await appendAudit({
      ...base,
      action: 'member.edit',
      before: { version: 1 },
      after: { version: 2 },
    });
    const rows = await db.select().from(auditLogs);

    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.id === original!.id)).toMatchObject({
      action: 'member.create',
      before: null,
      after: { version: 1 },
    });
    expect(rows.find((row) => row.action === 'member.edit')).toMatchObject({
      before: { version: 1 },
      after: { version: 2 },
    });
    expect(Object.keys(original!)).not.toContain('updatedAt');
  });

  it('refuses UPDATE and DELETE at the database level, even for zero-row statements', async () => {
    await appendAudit({
      actorId: auditorId,
      branchId: karnataka,
      action: 'member.create',
      entityType: 'member',
      entityId: 'KA-000001',
      before: null,
      after: null,
    });

    for (const statement of [
      "UPDATE audit_logs SET action = 'tampered'",
      "UPDATE audit_logs SET action = 'tampered' WHERE 1 = 0",
      'DELETE FROM audit_logs',
      'DELETE FROM audit_logs WHERE 1 = 0',
    ]) {
      await expectAppendOnlyRejection(statement);
    }
    expect(await db.select().from(auditLogs)).toHaveLength(1);
  });
});

describe('listAudit filters', () => {
  it('filters by actor, entity type and inclusive from/to dates', async () => {
    await insertAudit({ actorId: firstActorId, branchId: karnataka, createdAt: at(1) });
    await insertAudit({
      actorId: firstActorId,
      branchId: karnataka,
      entityType: 'share_holding',
      entityId: 'SH-1',
      createdAt: at(15),
    });
    await insertAudit({
      actorId: secondActorId,
      branchId: maharashtra,
      entityId: 'MH-000001',
      createdAt: new Date(Date.UTC(2026, 1, 1, 10)),
    });
    await insertAudit({
      actorId: secondActorId,
      branchId: karnataka,
      entityId: 'KA-000002',
      createdAt: at(60), // 2026-03-01 (2026 is not a leap year)
    });

    const byActor = await listAudit({ actorId: firstActorId, page: 1 }, adminId);
    expect(byActor.total).toBe(2);
    expect(byActor.rows).toHaveLength(2);
    expect(byActor.rows.every((row) => row.actorId === firstActorId)).toBe(true);

    const byEntity = await listAudit({ entityType: 'member', page: 1 }, adminId);
    expect(byEntity.total).toBe(3);
    expect(byEntity.rows.every((row) => row.entityType === 'member')).toBe(true);

    const between = await listAudit(
      { from: at(15), to: new Date(Date.UTC(2026, 1, 1, 23, 59, 59, 999)), page: 1 },
      adminId,
    );
    expect(between.total).toBe(2);
    expect(between.rows.map((row) => row.createdAt.toISOString())).toEqual([
      '2026-02-01T10:00:00.000Z',
      '2026-01-15T10:00:00.000Z',
    ]);

    const fromOnly = await listAudit({ from: new Date(Date.UTC(2026, 1, 1)), page: 1 }, adminId);
    expect(fromOnly.total).toBe(2);

    const toOnly = await listAudit({ to: at(15), page: 1 }, adminId);
    expect(toOnly.total).toBe(2);

    const combined = await listAudit(
      {
        actorId: secondActorId,
        entityType: 'member',
        from: at(1),
        to: new Date(Date.UTC(2026, 1, 28)),
        page: 1,
      },
      adminId,
    );
    expect(combined.total).toBe(1);
    expect(combined.rows[0]).toMatchObject({ branchId: maharashtra, entityId: 'MH-000001' });
  });

  it('orders newest first and paginates without changing the total', async () => {
    for (let index = 0; index < AUDIT_LOGS_PER_PAGE + 2; index += 1) {
      await insertAudit({
        actorId: firstActorId,
        branchId: karnataka,
        entityId: `KA-${String(index).padStart(6, '0')}`,
        createdAt: new Date(Date.UTC(2026, 0, 1) + index * 60_000),
      });
    }

    const first = await listAudit({ page: 1 }, adminId);
    expect(first.rows).toHaveLength(AUDIT_LOGS_PER_PAGE);
    expect(first.total).toBe(AUDIT_LOGS_PER_PAGE + 2);
    expect(first.rows[0]!.entityId).toBe(`KA-${String(AUDIT_LOGS_PER_PAGE + 1).padStart(6, '0')}`);

    const second = await listAudit({ page: 2 }, adminId);
    expect(second.rows).toHaveLength(2);
    expect(second.total).toBe(first.total);
    expect(second.rows.at(-1)!.entityId).toBe('KA-000000');

    // Invalid page numbers fall back to the first page.
    expect((await listAudit({ page: 0 }, adminId)).rows).toEqual(first.rows);
  });
});

describe('listAudit authorization', () => {
  it('denies non-auditors, unknown actors and inactive accounts', async () => {
    await insertAudit({ actorId: firstActorId, branchId: karnataka, createdAt: at(1) });
    const inactiveId = await createActor(await createRole('retired', [AUDIT]), [karnataka]);
    await db.update(users).set({ isActive: false }).where(eq(users.id, inactiveId));

    await expect(listAudit({ page: 1 }, nonAuditorId)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(listAudit({ page: 1 }, randomUUID())).rejects.toBeInstanceOf(ForbiddenError);
    await expect(listAudit({ page: 1 }, inactiveId)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      listAudit({ actorId: firstActorId, page: 1 }, nonAuditorId),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('limits an auditor to its branches, including when filters are supplied', async () => {
    await insertAudit({
      actorId: firstActorId,
      branchId: karnataka,
      entityType: 'member',
      entityId: 'KA-1',
      createdAt: at(1),
    });
    await insertAudit({
      actorId: firstActorId,
      branchId: maharashtra,
      entityType: 'member',
      entityId: 'MH-1',
      createdAt: at(2),
    });
    await insertAudit({
      actorId: secondActorId,
      branchId: maharashtra,
      entityType: 'share_holding',
      entityId: 'MH-2',
      createdAt: at(3),
    });

    const all = await listAudit({ page: 1 }, adminId);
    expect(all.total).toBe(3);

    const scoped = await listAudit({ actorId: firstActorId, page: 1 }, auditorId);
    expect(scoped.total).toBe(1);
    expect(scoped.rows[0]).toMatchObject({ branchId: karnataka, entityId: 'KA-1' });

    const scopedByEntity = await listAudit({ entityType: 'share_holding', page: 1 }, auditorId);
    expect(scopedByEntity).toEqual({ rows: [], total: 0 });

    const unassignedId = await createActor(await createRole('empty', [AUDIT]));
    expect(await listAudit({ page: 1 }, unassignedId)).toEqual({ rows: [], total: 0 });
  });
});
