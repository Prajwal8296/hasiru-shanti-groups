import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  auditLogs,
  branches,
  db,
  permissions,
  rolePermissions,
  roles,
  savingSchemes,
  society,
  userBranches,
  users,
} from '../../src/db';
import { ForbiddenError, invalidatePermissionCache } from '../../src/lib/rbac/guards';
import { PERMISSIONS } from '../../src/lib/rbac/permissions';
import {
  createScheme,
  DuplicateSchemeCodeError,
  listSchemes,
  schemeSchema,
} from '../../src/lib/savings/service';
import { createTestDb } from '../helpers/db';

let closeDb: () => Promise<void>;
let societyId: string;
let karnataka: string;
let maharashtra: string;

const VIEW = PERMISSIONS.SAVINGS_VIEW;
const OPEN = PERMISSIONS.SAVINGS_OPEN;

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

/** Direct insert keeps the audit table free for assertions about createScheme. */
async function insertScheme(
  branchId: string,
  code: string,
  rateBps = 500,
  name = `Scheme ${code}`,
) {
  const [scheme] = await db
    .insert(savingSchemes)
    .values({ societyId, branchId, code, name, rateBps })
    .returning();
  return scheme!;
}

beforeEach(async () => {
  const test = await createTestDb();
  closeDb = test.close;
  invalidatePermissionCache();
  const [tenant] = await db.insert(society).values({ name: 'Test Society' }).returning();
  societyId = tenant!.id;
  const [ka] = await db
    .insert(branches)
    .values({ societyId, code: 'KA', name: 'Karnataka' })
    .returning();
  const [mh] = await db
    .insert(branches)
    .values({ societyId, code: 'MH', name: 'Maharashtra' })
    .returning();
  karnataka = ka!.id;
  maharashtra = mh!.id;
});

afterEach(async () => {
  invalidatePermissionCache();
  await closeDb();
});

describe('schemeSchema', () => {
  it('accepts an integer rate in basis points from 0 to 10000 and rejects anything else', () => {
    const valid = { branchId: karnataka, code: 'REG', name: 'Regular', rateBps: 750 };
    expect(schemeSchema.safeParse(valid).success).toBe(true);
    expect(schemeSchema.safeParse({ ...valid, rateBps: 0 }).success).toBe(true);
    expect(schemeSchema.safeParse({ ...valid, rateBps: 10000 }).success).toBe(true);
    expect(schemeSchema.safeParse({ ...valid, rateBps: -1 }).success).toBe(false);
    expect(schemeSchema.safeParse({ ...valid, rateBps: 10001 }).success).toBe(false);
    expect(schemeSchema.safeParse({ ...valid, rateBps: 1.5 }).success).toBe(false);
  });

  it('requires a branch, code and name', () => {
    expect(schemeSchema.safeParse({ code: 'REG', name: 'Regular', rateBps: 500 }).success).toBe(
      false,
    );
    expect(schemeSchema.safeParse({ branchId: karnataka, name: 'Regular', rateBps: 500 }).success).toBe(
      false,
    );
    expect(schemeSchema.safeParse({ branchId: karnataka, code: 'REG', rateBps: 500 }).success).toBe(
      false,
    );
  });
});

describe('createScheme', () => {
  it('denies a non-admin viewer and writes nothing', async () => {
    const viewerRole = await createRole('viewer', [VIEW]);
    const viewerId = await createActor(viewerRole, [karnataka]);

    await expect(
      createScheme(
        { branchId: karnataka, code: 'REG', name: 'Regular', rateBps: 500 },
        viewerId,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(await db.select().from(savingSchemes)).toHaveLength(0);
    expect(await db.select().from(auditLogs)).toHaveLength(0);
  });

  it('denies an actor with savings.open on a branch it is not assigned to', async () => {
    const managerRole = await createRole('manager', [VIEW, OPEN]);
    const managerId = await createActor(managerRole, [karnataka]);

    await expect(
      createScheme({ branchId: maharashtra, code: 'REG', name: 'Regular', rateBps: 500 }, managerId),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(await db.select().from(savingSchemes)).toHaveLength(0);
    expect(await db.select().from(auditLogs)).toHaveLength(0);
  });

  it('rejects a duplicate code in the same branch and leaves the first row intact', async () => {
    const adminRole = await createRole('admin', [VIEW, OPEN]);
    const adminId = await createActor(adminRole, [karnataka, maharashtra]);

    const created = await createScheme(
      { branchId: karnataka, code: 'REG', name: 'Regular', rateBps: 500 },
      adminId,
    );
    expect(created.code).toBe('REG');
    await expect(
      createScheme(
        { branchId: karnataka, code: 'REG', name: 'Duplicate', rateBps: 600 },
        adminId,
      ),
    ).rejects.toBeInstanceOf(DuplicateSchemeCodeError);
    expect(await db.select().from(savingSchemes)).toHaveLength(1);
    expect(await db.select().from(auditLogs)).toHaveLength(1);
  });

  it('allows the same code in another branch', async () => {
    const adminRole = await createRole('admin', [VIEW, OPEN]);
    const adminId = await createActor(adminRole, [karnataka, maharashtra]);

    await createScheme(
      { branchId: karnataka, code: 'REG', name: 'Regular KA', rateBps: 500 },
      adminId,
    );
    const second = await createScheme(
      { branchId: maharashtra, code: 'REG', name: 'Regular MH', rateBps: 600 },
      adminId,
    );
    expect(second.branchId).toBe(maharashtra);
    expect(await db.select().from(savingSchemes)).toHaveLength(2);
  });

  it('appends one audit row for the actor and the new scheme', async () => {
    const adminRole = await createRole('admin', [VIEW, OPEN]);
    const adminId = await createActor(adminRole, [karnataka]);

    const scheme = await createScheme(
      { branchId: karnataka, code: 'REG', name: 'Regular', rateBps: 750 },
      adminId,
    );
    const logs = await db.select().from(auditLogs);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      actorId: adminId,
      branchId: scheme.branchId,
      action: 'saving_scheme.create',
      entityType: 'saving_scheme',
      entityId: scheme.id,
    });
    expect(logs[0]!.after).toMatchObject({
      branchId: karnataka,
      code: 'REG',
      name: 'Regular',
      rateBps: 750,
    });
  });
});

describe('listSchemes', () => {
  it('shows only the assigned branch to a scoped actor, and all branches to an admin', async () => {
    const managerRole = await createRole('manager', [VIEW, OPEN]);
    const managerId = await createActor(managerRole, [karnataka]);
    const adminRole = await createRole('admin', [VIEW, OPEN]);
    const adminId = await createActor(adminRole);

    await insertScheme(karnataka, 'KA_REG');
    await insertScheme(maharashtra, 'MH_REG');

    expect((await listSchemes(managerId)).map((row) => row.code)).toEqual(['KA_REG']);
    expect((await listSchemes(adminId)).map((row) => row.code)).toEqual(['KA_REG', 'MH_REG']);
  });

  it('returns nothing for a scoped actor with no branch assignments', async () => {
    const viewerRole = await createRole('viewer', [VIEW]);
    const viewerId = await createActor(viewerRole);
    await insertScheme(karnataka, 'KA_REG');

    expect(await listSchemes(viewerId)).toEqual([]);
  });

  it('denies an actor without savings.view', async () => {
    const guestRole = await createRole('guest', [OPEN]);
    const guestId = await createActor(guestRole, [karnataka]);

    await expect(listSchemes(guestId)).rejects.toBeInstanceOf(ForbiddenError);
  });
});
