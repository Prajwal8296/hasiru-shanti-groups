import { and, eq, inArray } from 'drizzle-orm';
import { hashPassword, verifyPassword } from '../lib/auth/password';
import { revokeUserSessions } from '../lib/auth/sessions';
import { formatMemberNo } from '../lib/ids';
import { ALL_PERMISSIONS, DEFAULT_ROLE_PERMISSIONS } from '../lib/rbac/permissions';
import { getDb, type Db } from './client';
import {
  branches,
  ledgerAccounts,
  members,
  permissions,
  rolePermissions,
  roles,
  society,
  userBranches,
  users,
} from './schema';

const ROLE_NAMES = ['admin', 'manager', 'accountant', 'collector', 'viewer'] as const;

/** Idempotently write the permission catalog and every seeded role's grants. */
async function seedPermissionMatrix(db: Db): Promise<void> {
  const keys = [
    ...new Set([
      ...ALL_PERMISSIONS,
      ...ROLE_NAMES.flatMap((name) => [...(DEFAULT_ROLE_PERMISSIONS[name] ?? [])]),
    ]),
  ];
  for (const key of keys) {
    await db.insert(permissions).values({ key }).onConflictDoNothing();
  }
  const catalog = await db
    .select({ id: permissions.id, key: permissions.key })
    .from(permissions)
    .where(inArray(permissions.key, keys));
  const permissionIds = new Map(catalog.map((row) => [row.key, row.id]));

  for (const name of ROLE_NAMES) {
    const [role] = await db.select().from(roles).where(eq(roles.name, name)).limit(1);
    if (!role) {
      throw new Error(`Seed could not create the ${name} role`);
    }
    for (const key of DEFAULT_ROLE_PERMISSIONS[name] ?? []) {
      const permissionId = permissionIds.get(key);
      if (!permissionId) {
        throw new Error(`Seed could not create the ${key} permission`);
      }
      await db
        .insert(rolePermissions)
        .values({ roleId: role.id, permissionId })
        .onConflictDoNothing();
    }
  }
}

/**
 * Idempotently create the fixed posting accounts for every branch. The codes
 * are fixed because the savings and holdings services resolve them by
 * `(branchId, code)`; the unique (branch_id, code) index makes re-seeding safe.
 */
async function seedLedgerAccounts(db: Db): Promise<void> {
  const allBranches = await db.select({ id: branches.id }).from(branches);
  for (const branch of allBranches) {
    for (const account of [
      { code: 'CASH', name: 'Cash', type: 'asset' },
      { code: 'SAVINGS_LIABILITY', name: 'Member savings liability', type: 'liability' },
      { code: 'SHARE_CAPITAL', name: 'Member share capital', type: 'equity' },
    ]) {
      await db
        .insert(ledgerAccounts)
        .values({ branchId: branch.id, ...account })
        .onConflictDoNothing();
    }
  }
}

/**
 * Idempotent seed: society, KA branch, roles, permission matrix and first admin.
 * The production CLI passes an explicitly validated password; tests may use the
 * development default.
 */
export async function seed(
  db: Db = getDb(),
  password: string = process.env.SEED_USER_PASSWORD ?? 'ChangeMe123!',
): Promise<void> {
  let [tenant] = await db.select().from(society).limit(1);
  if (!tenant) {
    [tenant] = await db
      .insert(society)
      .values({ name: 'Hasiru Shanti Cooperative Society', shortName: 'HSCS' })
      .returning();
  }
  if (!tenant) {
    throw new Error('Seed could not create the society');
  }

  let [branch] = await db.select().from(branches).where(eq(branches.code, 'KA')).limit(1);
  if (!branch) {
    [branch] = await db
      .insert(branches)
      .values({ societyId: tenant.id, code: 'KA', name: 'Karnataka' })
      .returning();
  }
  if (!branch) {
    throw new Error('Seed could not create the KA branch');
  }

  for (const name of ROLE_NAMES) {
    const [existing] = await db.select().from(roles).where(eq(roles.name, name)).limit(1);
    if (!existing) {
      await db.insert(roles).values({ name }).onConflictDoNothing();
    }
  }
  await seedPermissionMatrix(db);

  const [adminRole] = await db.select().from(roles).where(eq(roles.name, 'admin')).limit(1);
  if (!adminRole) {
    throw new Error('Seed could not create the admin role');
  }

  let [admin] = await db
    .select()
    .from(users)
    .where(eq(users.email, 'demo@hasirushanti.in'))
    .limit(1);
  if (!admin) {
    const passwordHash = await hashPassword(password);
    [admin] = await db
      .insert(users)
      .values({
        email: 'demo@hasirushanti.in',
        passwordHash,
        name: 'Demo Administrator',
        roleId: adminRole.id,
      })
      .returning();
  }
  if (!admin) {
    throw new Error('Seed could not create the demo admin');
  }

  const [link] = await db
    .select()
    .from(userBranches)
    .where(and(eq(userBranches.userId, admin.id), eq(userBranches.branchId, branch.id)))
    .limit(1);
  if (!link) {
    await db
      .insert(userBranches)
      .values({ userId: admin.id, branchId: branch.id })
      .onConflictDoNothing();
  }

  const memberNo = formatMemberNo('KA', 1);
  const [demoMember] = await db
    .select()
    .from(members)
    .where(and(eq(members.branchId, branch.id), eq(members.memberNo, memberNo)))
    .limit(1);
  if (!demoMember) {
    await db
      .insert(members)
      .values({
        branchId: branch.id,
        memberNo,
        name: 'Demo Member',
        enrollDate: '2026-01-01',
        mobile: '9000000000',
        aadhaarOrGst: '000000000000',
        pan: 'ABCDE1234F',
      })
      .onConflictDoNothing();
  }

  await seedLedgerAccounts(db);
}

/**
 * Rotate a seeded account's password. Used by `pnpm db:change-password` after
 * bootstrap so the go-live checklist can require a society-owned password.
 */
export async function changeUserPassword(
  email: string,
  password: string,
  db: Db = getDb(),
): Promise<void> {
  const passwordHash = await hashPassword(password);
  await db.transaction(async (tx) => {
    const updated = await tx
      .update(users)
      .set({ passwordHash, updatedAt: new Date() })
      .where(eq(users.email, email.trim().toLowerCase()))
      .returning({ id: users.id });
    if (updated.length === 0) {
      throw new Error(`User not found: ${email}`);
    }
    await revokeUserSessions(updated[0]!.id, tx);
  });
}

/** Verify a stored password for the bootstrap CLI/tests. */
export async function passwordMatches(userPasswordHash: string, password: string): Promise<boolean> {
  return verifyPassword(userPasswordHash, password);
}
