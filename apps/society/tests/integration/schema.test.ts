import { eq, sql } from 'drizzle-orm';
import { verify } from '@node-rs/argon2';
import { describe, expect, it } from 'vitest';
import { formatMemberNo } from '../../src/lib/ids';
import { ALL_PERMISSIONS } from '../../src/lib/rbac/permissions';
import {
  appendAudit,
  decryptPiiWithAudit,
} from '../../src/lib/audit';
import {
  auditLogs,
  branches,
  ledgerAccounts,
  members,
  permissions,
  rolePermissions,
  ruleConfigs,
  roles,
  society,
  users,
} from '../../src/db/schema';
import { seed } from '../../src/db/seed';
import { db as defaultDb, getDb } from '../../src/db/client';
import { createTestDb } from '../helpers/db';

describe('foundation schema migration', () => {
  it('creates the core tables and stores ledger amounts as bigint paise', async () => {
    const { db, close } = await createTestDb();
    try {
      const result = await db.execute(sql`
        SELECT table_name, column_name, data_type
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name IN ('branches', 'members', 'ledger_entries', 'audit_logs')
      `);
      const columns = result.rows as Array<{
        table_name: string;
        column_name: string;
        data_type: string;
      }>;

      for (const table of ['branches', 'members', 'ledger_entries', 'audit_logs']) {
        expect(
          columns.some((column) => column.table_name === table),
          `${table} should exist`,
        ).toBe(true);
      }
      expect(
        columns.find(
          (column) =>
            column.table_name === 'ledger_entries' && column.column_name === 'paise',
        )?.data_type,
      ).toBe('bigint');
    } finally {
      await close();
    }
  });

  it('enforces the unique branch code and the members branch/number index', async () => {
    const { db, close } = await createTestDb();
    try {
      const indexes = await db.execute(sql`
        SELECT indexname FROM pg_indexes
        WHERE schemaname = 'public' AND tablename IN ('branches', 'members')
      `);
      const names = (indexes.rows as Array<{ indexname: string }>).map(
        (row) => row.indexname,
      );
      expect(names.some((name) => name.includes('branches_code'))).toBe(true);
      expect(names.some((name) => name.includes('members_branch_id_member_no'))).toBe(true);

      const [tenant] = await db
        .insert(society)
        .values({ name: 'Test Society' })
        .returning();
      await db
        .insert(branches)
        .values({ societyId: tenant.id, code: 'KA', name: 'Karnataka' });
      await expect(
        db
          .insert(branches)
          .values({ societyId: tenant.id, code: 'KA', name: 'Duplicate' }),
      ).rejects.toThrow();
    } finally {
      await close();
    }
  });

  it('stores KYC identifiers encrypted at rest and only decrypts through a logged path', async () => {
    const { db, close } = await createTestDb();
    try {
      const [tenant] = await db
        .insert(society)
        .values({ name: 'Test Society' })
        .returning();
      const [branch] = await db
        .insert(branches)
        .values({ societyId: tenant.id, code: 'KA', name: 'Karnataka' })
        .returning();
      const [role] = await db.insert(roles).values({ name: 'viewer' }).returning();
      const [actor] = await db
        .insert(users)
        .values({
          email: 'kyc@example.test',
          passwordHash: 'hash',
          name: 'KYC Reader',
          roleId: role.id,
        })
        .returning();
      const aadhaar = '123456789012';
      const pan = 'ABCDE1234F';
      const [member] = await db
        .insert(members)
        .values({
          branchId: branch.id,
          memberNo: formatMemberNo('KA', 1),
          name: 'Test Member',
          enrollDate: '2026-01-01',
          mobile: '9876543210',
          aadhaarOrGst: aadhaar,
          pan,
        })
        .returning();

      // A plain Drizzle read returns ciphertext: no silent decryption.
      expect(member.aadhaarOrGst).toMatch(/^enc:v1:/);
      expect(member.pan).toMatch(/^enc:v1:/);
      expect(member.aadhaarOrGst).not.toContain(aadhaar);
      expect(member.pan).not.toContain(pan);

      const raw = await db.execute(sql`
        SELECT aadhaar_or_gst, pan FROM members WHERE id = ${member.id}
      `);
      const stored = raw.rows[0] as { aadhaar_or_gst: string; pan: string };
      expect(stored.aadhaar_or_gst).not.toContain(aadhaar);
      expect(stored.pan).not.toContain(pan);
      expect((await db.select().from(members))[0].pan).toBe(stored.pan);

      const decrypted = await decryptPiiWithAudit(
        {
          value: stored.aadhaar_or_gst,
          actorId: actor.id,
          branchId: branch.id,
          entityType: 'member',
          entityId: member.id,
          field: 'aadhaarOrGst',
        },
        db,
      );
      expect(decrypted).toBe(aadhaar);

      const auditRows = await db.select().from(auditLogs);
      expect(auditRows).toHaveLength(1);
      expect(auditRows[0]).toMatchObject({
        actorId: actor.id,
        branchId: branch.id,
        action: 'pii.decrypt',
        entityType: 'member',
        entityId: member.id,
      });
      expect(JSON.stringify(auditRows[0].after)).not.toContain(aadhaar);
      expect(JSON.stringify(auditRows[0].after)).not.toContain(pan);
    } finally {
      await close();
    }
  });

  it('requires a branch on rule configs, verifications and import batches', async () => {
    const { db, close } = await createTestDb();
    try {
      const columns = await db.execute(sql`
        SELECT table_name, column_name, is_nullable
        FROM information_schema.columns
        WHERE table_schema = 'public' AND column_name = 'branch_id'
          AND table_name IN ('rule_configs', 'rule_verifications', 'import_batches')
      `);
      expect(columns.rows).toHaveLength(3);
      for (const column of columns.rows as Array<{ is_nullable: string }>) {
        expect(column.is_nullable).toBe('NO');
      }

      const [tenant] = await db
        .insert(society)
        .values({ name: 'Test Society' })
        .returning();
      const [branch] = await db
        .insert(branches)
        .values({ societyId: tenant.id, code: 'KA', name: 'Karnataka' })
        .returning();
      await expect(
        db.execute(sql`INSERT INTO rule_configs (branch_id) VALUES (NULL)`),
      ).rejects.toThrow();
      await expect(
        db.execute(sql`INSERT INTO import_batches (branch_id) VALUES (NULL)`),
      ).rejects.toThrow();
      const [config] = await db
        .insert(ruleConfigs)
        .values({ branchId: branch.id })
        .returning();
      await expect(
        db.execute(sql`
          INSERT INTO rule_verifications (config_id, branch_id)
          VALUES (${config.id}, NULL)
        `),
      ).rejects.toThrow();
    } finally {
      await close();
    }
  });

  it('rejects numeric or fractional rate and charge values in rule jsonb', async () => {
    const { db, close } = await createTestDb();
    try {
      const [tenant] = await db
        .insert(society)
        .values({ name: 'Test Society' })
        .returning();
      const [branch] = await db
        .insert(branches)
        .values({ societyId: tenant.id, code: 'KA', name: 'Karnataka' })
        .returning();

      await expect(
        db.execute(sql`
          INSERT INTO rule_configs (branch_id, fd_rates_bps)
          VALUES (${branch.id}, '[{"tenorMonths":12,"rateBps":700}]'::jsonb)
        `),
      ).rejects.toThrow();
      await expect(
        db.execute(sql`
          INSERT INTO rule_configs (branch_id, fd_rates_bps)
          VALUES (${branch.id}, '[{"tenorMonths":"12","rateBps":1.5}]'::jsonb)
        `),
      ).rejects.toThrow();
      await expect(
        db.execute(sql`
          INSERT INTO rule_configs (branch_id, charge_schedule)
          VALUES (${branch.id}, '[{"code":"service","paise":1.5}]'::jsonb)
        `),
      ).rejects.toThrow();

      const [config] = await db
        .insert(ruleConfigs)
        .values({
          branchId: branch.id,
          fdRatesBps: [{ tenorMonths: '12', rateBps: '700' }],
          chargeSchedule: [{ code: 'service', paise: '150' }],
        })
        .returning();
      expect(config.fdRatesBps).toEqual([{ tenorMonths: '12', rateBps: '700' }]);
      expect(config.chargeSchedule).toEqual([{ code: 'service', paise: '150' }]);
    } finally {
      await close();
    }
  });

  it('appends audit rows with actor, branch and before/after payloads', async () => {
    const { db, close } = await createTestDb();
    try {
      const [tenant] = await db
        .insert(society)
        .values({ name: 'Test Society' })
        .returning();
      const [branch] = await db
        .insert(branches)
        .values({ societyId: tenant.id, code: 'KA', name: 'Karnataka' })
        .returning();
      const [role] = await db.insert(roles).values({ name: 'viewer' }).returning();
      const [actor] = await db
        .insert(users)
        .values({
          email: 'actor@example.test',
          passwordHash: 'hash',
          name: 'Actor',
          roleId: role.id,
        })
        .returning();

      await appendAudit({
        actorId: actor.id,
        branchId: branch.id,
        action: 'member.create',
        entityType: 'member',
        entityId: 'KA-000001',
        before: null,
        after: { name: 'Test Member' },
      }, db);

      const rows = await db.select().from(auditLogs);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        actorId: actor.id,
        branchId: branch.id,
        action: 'member.create',
        entityType: 'member',
        entityId: 'KA-000001',
      });
      expect(rows[0].before).toBeNull();
      expect(rows[0].after).toEqual({ name: 'Test Member' });
      expect(rows[0].createdAt).toBeInstanceOf(Date);
      expect(Object.keys(rows[0])).not.toContain('updatedAt');
    } finally {
      await close();
    }
  });

  it('routes the default db handle and appendAudit to the injected test database', async () => {
    const { db, close } = await createTestDb();
    try {
      expect(getDb()).toBe(db);
      const [tenant] = await defaultDb
        .insert(society)
        .values({ name: 'Default Handle Society' })
        .returning();
      const [branch] = await defaultDb
        .insert(branches)
        .values({ societyId: tenant.id, code: 'KA', name: 'Karnataka' })
        .returning();
      const [role] = await defaultDb.insert(roles).values({ name: 'viewer' }).returning();
      const [actor] = await defaultDb
        .insert(users)
        .values({ email: 'audit@example.test', passwordHash: 'hash', name: 'Actor', roleId: role.id })
        .returning();

      await appendAudit({
        actorId: actor.id,
        branchId: branch.id,
        action: 'society.create',
        entityType: 'society',
        entityId: tenant.id,
        before: null,
        after: { name: tenant.name },
      });

      expect(await db.select().from(auditLogs)).toHaveLength(1);
    } finally {
      await close();
    }
  });

  it('seeds the society, KA branch, five roles and the demo admin', async () => {
    const { db, close } = await createTestDb();
    const originalPassword = process.env.SEED_USER_PASSWORD;
    try {
      process.env.SEED_USER_PASSWORD = 'SeedSecret123!';
      await seed(db);

      expect(await db.select().from(society)).toHaveLength(1);
      const seededBranches = await db.select().from(branches);
      expect(seededBranches).toHaveLength(1);
      expect(seededBranches[0].code).toBe('KA');
      const seededRoles = (await db.select().from(roles)).map((role) => role.name);
      expect(seededRoles).toEqual([
        'admin',
        'manager',
        'accountant',
        'collector',
        'viewer',
      ]);
      const catalog = (await db.select().from(permissions)).map((row) => row.key);
      expect([...catalog].sort()).toEqual([...ALL_PERMISSIONS].sort());
      const [adminRole] = await db.select().from(roles).where(eq(roles.name, 'admin'));
      const adminGrants = await db
        .select()
        .from(rolePermissions)
        .where(eq(rolePermissions.roleId, adminRole!.id));
      expect(adminGrants).toHaveLength(ALL_PERMISSIONS.length);

      const seededUsers = await db.select().from(users);
      expect(seededUsers).toHaveLength(1);
      expect(seededUsers[0].email).toBe('demo@hasirushanti.in');
      expect(await verify(seededUsers[0].passwordHash, 'SeedSecret123!')).toBe(true);

      const demoMembers = await db.select().from(members);
      expect(demoMembers).toHaveLength(1);
      expect(demoMembers[0].memberNo).toBe(formatMemberNo('KA', 1));
    } finally {
      if (originalPassword === undefined) {
        delete process.env.SEED_USER_PASSWORD;
      } else {
        process.env.SEED_USER_PASSWORD = originalPassword;
      }
      await close();
    }
  });

  it('seeds exact savings grants and cash/savings liability accounts for every branch', async () => {
    const { db, close } = await createTestDb();
    try {
      await seed(db);

      const savingsGrants = async (roleName: string): Promise<string[]> => {
        const [role] = await db.select().from(roles).where(eq(roles.name, roleName)).limit(1);
        const rows = await db
          .select({ key: permissions.key })
          .from(rolePermissions)
          .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
          .where(eq(rolePermissions.roleId, role!.id));
        return rows
          .map((row) => row.key)
          .filter((key) => key.startsWith('savings.'))
          .sort();
      };
      expect(await savingsGrants('admin')).toEqual([
        'savings.open',
        'savings.reverse',
        'savings.transact',
        'savings.view',
      ]);
      expect(await savingsGrants('manager')).toEqual([
        'savings.open',
        'savings.transact',
        'savings.view',
      ]);
      expect(await savingsGrants('accountant')).toEqual([
        'savings.open',
        'savings.transact',
        'savings.view',
      ]);
      expect(await savingsGrants('collector')).toEqual(['savings.transact', 'savings.view']);
      expect(await savingsGrants('viewer')).toEqual(['savings.view']);

      const [seededBranch] = await db.select().from(branches);
      const accounts = await db.select().from(ledgerAccounts);
      expect(
        accounts
          .map((account) => ({
            branchId: account.branchId,
            code: account.code,
            type: account.type,
          }))
          .sort((a, b) => a.code.localeCompare(b.code)),
      ).toEqual([
        { branchId: seededBranch!.id, code: 'CASH', type: 'asset' },
        { branchId: seededBranch!.id, code: 'SAVINGS_LIABILITY', type: 'liability' },
      ]);

      // A second seed must be idempotent and cover branches added after bootstrap.
      await db
        .insert(branches)
        .values({ societyId: seededBranch!.societyId, code: 'MH', name: 'Maharashtra' });
      await seed(db);
      const allBranches = await db.select().from(branches);
      const allAccounts = await db.select().from(ledgerAccounts);
      expect(allBranches).toHaveLength(2);
      expect(allAccounts).toHaveLength(4);
      for (const branch of allBranches) {
        expect(
          allAccounts
            .filter((account) => account.branchId === branch.id)
            .map((account) => account.code)
            .sort(),
        ).toEqual(['CASH', 'SAVINGS_LIABILITY']);
      }
    } finally {
      await close();
    }
  });
});
