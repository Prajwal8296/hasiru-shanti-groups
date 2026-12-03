import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { cookieStore } = vi.hoisted(() => ({
  cookieStore: new Map<string, string>(),
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = cookieStore.get(name);
      return value === undefined ? undefined : { name, value };
    },
  }),
}));

vi.mock('next/navigation', () => ({
  redirect: (path: string) => {
    const error = new Error(`redirect:${path}`) as Error & { digest?: string };
    error.digest = `NEXT_REDIRECT;${path}`;
    throw error;
  },
}));

import MemberDetailPage from '../../src/app/(app)/members/[id]/page';
import { auditLogs, branches, db, roles, userBranches, users } from '../../src/db';
import { seed } from '../../src/db/seed';
import { hashPassword } from '../../src/lib/auth/password';
import { createSession, SESSION_COOKIE_NAME } from '../../src/lib/auth/sessions';
import { createMember } from '../../src/lib/members/service';
import { invalidatePermissionCache } from '../../src/lib/rbac/guards';
import { createTestDb } from '../helpers/db';

let closeDb: () => Promise<void>;

beforeEach(async () => {
  const test = await createTestDb();
  closeDb = test.close;
  cookieStore.clear();
  invalidatePermissionCache();
});

afterEach(async () => {
  invalidatePermissionCache();
  cookieStore.clear();
  await closeDb();
});

/** Seed the demo tenant and create one member whose KYC is fully populated. */
async function createMemberWithKyc(): Promise<{ memberId: string; branchId: string }> {
  await seed(db);
  const [admin] = await db.select().from(users).where(eq(users.email, 'demo@hasirushanti.in'));
  const [branch] = await db.select().from(branches).where(eq(branches.code, 'KA'));
  if (!admin || !branch) {
    throw new Error('seed did not create the demo admin and KA branch');
  }

  const member = await createMember(
    {
      branchId: branch.id,
      name: 'Anita Rao',
      guardianName: 'Lakshmi Rao',
      seniorCitizen: false,
      enrollDate: '2026-01-15',
      aadhaarOrGst: '123456789012',
      pan: 'ABCDE1234F',
      kycStatus: 'pending',
      mobile: '9876543210',
      status: 'active',
    },
    admin.id,
  );
  return { memberId: member.id, branchId: branch.id };
}

/** Insert a user with a seeded role, assign the branch and sign them in. */
async function signInAs(roleName: string, branchId: string): Promise<void> {
  const [role] = await db.select().from(roles).where(eq(roles.name, roleName));
  if (!role) {
    throw new Error(`seed did not create the ${roleName} role`);
  }
  const [user] = await db
    .insert(users)
    .values({
      email: `${roleName}-${randomUUID()}@example.test`,
      passwordHash: await hashPassword('ViewerPass123!'),
      name: `Test ${roleName}`,
      roleId: role.id,
    })
    .returning();
  await db.insert(userBranches).values({ userId: user!.id, branchId });
  const { token } = await createSession(user!.id);
  cookieStore.set(SESSION_COOKIE_NAME, token);
}

async function renderMember(memberId: string): Promise<string> {
  return renderToStaticMarkup(
    await MemberDetailPage({
      params: Promise.resolve({ id: memberId }),
      searchParams: Promise.resolve({}),
    }),
  );
}

async function decryptAuditRows(memberId: string) {
  return db
    .select()
    .from(auditLogs)
    .where(and(eq(auditLogs.action, 'pii.decrypt'), eq(auditLogs.entityId, memberId)));
}

describe('member detail KYC rendering', () => {
  it('masks Aadhaar and PAN for a viewer without writing a decrypt audit row', async () => {
    const { memberId, branchId } = await createMemberWithKyc();
    await signInAs('viewer', branchId);

    const html = await renderMember(memberId);

    expect(html).toContain('••••••••9012');
    expect(html).toContain('••••••234F');
    expect(html).not.toContain('123456789012');
    expect(html).not.toContain('ABCDE1234F');
    expect(html).toContain('kyc.view');
    expect(await decryptAuditRows(memberId)).toHaveLength(0);
  });

  it('shows full identifiers to a manager and writes one decrypt audit row per field', async () => {
    const { memberId, branchId } = await createMemberWithKyc();
    await signInAs('manager', branchId);

    const html = await renderMember(memberId);

    expect(html).toContain('123456789012');
    expect(html).toContain('ABCDE1234F');
    expect(html).not.toContain('••••••••1234');

    const rows = await decryptAuditRows(memberId);
    expect(rows).toHaveLength(2);
    expect(
      rows
        .map((row) => (row.after as { field?: string } | null)?.field)
        .sort(),
    ).toEqual(['aadhaarOrGst', 'pan']);
    expect(rows.every((row) => row.entityType === 'member')).toBe(true);
  });
});
