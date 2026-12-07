import { eq } from 'drizzle-orm';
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

import SavingsAccountDetailPage from '../../src/app/(app)/savings/accounts/[id]/page';
import {
  branches,
  db,
  members,
  savingAccounts,
  savingSchemes,
  savingTransactions,
  society,
  users,
  vouchers,
} from '../../src/db';
import { seed } from '../../src/db/seed';
import { createSession, SESSION_COOKIE_NAME } from '../../src/lib/auth/sessions';
import { invalidatePermissionCache } from '../../src/lib/rbac/guards';
import { createTestDb } from '../helpers/db';

let closeDb: () => Promise<void>;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

/** Seed the demo tenant, open an account for the demo member and sign in the admin. */
async function seedAccount(): Promise<string> {
  await seed(db);
  const [admin] = await db.select().from(users).where(eq(users.email, 'demo@hasirushanti.in'));
  const [branch] = await db.select().from(branches).where(eq(branches.code, 'KA'));
  const [tenant] = await db.select().from(society);
  if (!admin || !branch || !tenant) {
    throw new Error('seed did not create the demo admin, KA branch and society');
  }
  const [member] = await db
    .select()
    .from(members)
    .where(eq(members.memberNo, 'KA-000001'));
  if (!member) {
    throw new Error('seed did not create the demo member');
  }
  const [scheme] = await db
    .insert(savingSchemes)
    .values({
      societyId: tenant.id,
      branchId: branch.id,
      code: 'REG',
      name: 'Regular',
      rateBps: 500,
    })
    .returning();
  const [account] = await db
    .insert(savingAccounts)
    .values({
      branchId: branch.id,
      memberId: member.id,
      schemeId: scheme!.id,
      accountNo: 'KA-SB-000001',
      status: 'active',
      balancePaise: 0n,
      openedOn: '2026-01-01',
    })
    .returning();
  if (!account) {
    throw new Error('test account insert did not return a row');
  }
  const { token } = await createSession(admin.id);
  cookieStore.set(SESSION_COOKIE_NAME, token);
  return account.id;
}

async function renderDetail(
  accountId: string,
  searchParams: Record<string, string | string[]> = {},
): Promise<string> {
  return renderToStaticMarkup(
    await SavingsAccountDetailPage({
      params: Promise.resolve({ id: accountId }),
      searchParams: Promise.resolve(searchParams),
    }),
  );
}

/** The text of the page's error alert, or null when no alert rendered. */
function alertText(html: string): string | null {
  const match = html.match(/<p role="alert"[^>]*>(.*?)<\/p>/s);
  return match ? match[1]! : null;
}

describe('savings account detail posting tokens', () => {
  it('renders a distinct request id for the deposit and withdrawal forms', async () => {
    const accountId = await seedAccount();

    const html = await renderDetail(accountId);

    const requestIds = [...html.matchAll(/<input[^>]*name="requestId"[^>]*value="([^"]+)"/g)].map(
      (match) => match[1]!,
    );
    expect(requestIds).toHaveLength(2);
    expect(new Set(requestIds).size).toBe(2);
    expect(requestIds.every((value) => UUID_PATTERN.test(value))).toBe(true);
    expect(html).toContain('Post deposit');
    expect(html).toContain('Post withdrawal');
  });

  it('shows the available and requested balances and preserves the typed input', async () => {
    const accountId = await seedAccount();

    const html = await renderDetail(accountId, {
      error: 'insufficient',
      available: '10000',
      requested: '25000',
      amount: '250',
      memo: 'Rent',
    });

    expect(alertText(html)).toBe('Insufficient balance. Available ₹100.00; you tried ₹250.00.');
    expect(html).toContain('value="250"');
    expect(html).toContain('value="Rent"');
  });

  it('explains an unverified rules gate without leaking internals', async () => {
    const accountId = await seedAccount();

    const html = await renderDetail(accountId, { error: 'rules' });

    expect(alertText(html)).toBe(
      'Financial rules for this branch are not verified. Ask the accountant to verify them.',
    );
  });

  it('explains an already reversed transaction', async () => {
    const accountId = await seedAccount();

    const html = await renderDetail(accountId, { error: 'already' });

    expect(alertText(html)).toBe('This transaction has already been reversed.');
  });
});

describe('savings account detail pagination', () => {
  async function seedHistory(): Promise<string> {
    const accountId = await seedAccount();
    const [account] = await db
      .select()
      .from(savingAccounts)
      .where(eq(savingAccounts.id, accountId));
    const base = Date.parse('2026-01-01T00:00:00.000Z');
    const inserted = await db
      .insert(vouchers)
      .values(
        Array.from({ length: 31 }, (_, index) => ({
          branchId: account!.branchId,
          voucherNo: `PV-${index}`,
          memo: `Memo ${index}`,
        })),
      )
      .returning({ id: vouchers.id });
    await db.insert(savingTransactions).values(
      inserted.map((voucher, index) => ({
        branchId: account!.branchId,
        accountId,
        voucherId: voucher.id,
        type: 'deposit' as const,
        paise: 1n,
        createdAt: new Date(base + index * 1000),
      })),
    );
    return accountId;
  }

  it('shows the first page with a next link', async () => {
    const accountId = await seedHistory();

    const html = await renderDetail(accountId);

    expect(html).toContain('Page 1 of 2');
    expect(html).toContain('30 posted rows');
    expect(html).toContain(`href="/savings/accounts/${accountId}?page=2"`);
    expect(html).toContain('Next');
  });

  it('shows the second page with a previous link', async () => {
    const accountId = await seedHistory();

    const html = await renderDetail(accountId, { page: '2' });

    expect(html).toContain('Page 2 of 2');
    expect(html).toContain('1 posted row');
    expect(html).toContain(`href="/savings/accounts/${accountId}?page=1"`);
    expect(html).toContain('Previous');
  });
});
