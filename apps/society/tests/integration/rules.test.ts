import { randomUUID } from 'node:crypto';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { eq } from 'drizzle-orm';
import { ZodError } from 'zod';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { cookieStore } = vi.hoisted(() => ({ cookieStore: new Map<string, string>() }));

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

import HomePage from '../../src/app/(app)/page';
import RulesPage from '../../src/app/(app)/settings/rules/page';
import {
  auditLogs,
  branches,
  db,
  permissions,
  rolePermissions,
  roles,
  ruleConfigs,
  ruleVerifications,
  society,
  userBranches,
  users,
} from '../../src/db';
import {
  assertRulesVerified,
  getRules,
  listRuleStatuses,
  RulesNotVerifiedError,
  saveRules,
  verifyRules,
  type SaveRulesInput,
} from '../../src/lib/rules/gate';
import { createSession, SESSION_COOKIE_NAME } from '../../src/lib/auth/sessions';
import { rulesSchema } from '../../src/lib/rules/schema';
import { ForbiddenError, invalidatePermissionCache } from '../../src/lib/rbac/guards';
import { PERMISSIONS } from '../../src/lib/rbac/permissions';
import { createTestDb } from '../helpers/db';

let closeDb: () => Promise<void>;
let karnataka: string;
let maharashtra: string;
let writerId: string;
let verifierId: string;
let viewerId: string;
let otherBranchWriterId: string;

const CONFIGURE = PERMISSIONS.RULES_CONFIGURE;
const VERIFY = PERMISSIONS.RULES_VERIFY;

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

const validRules: SaveRulesInput = {
  branchId: '', // filled in by each test
  savingsRateBps: 600,
  fdRatesBps: [{ tenorMonths: '12', rateBps: '650' }],
  rdRateBps: 550,
  penaltyBps: 100,
  chargeSchedule: [{ code: 'LATE_FEE', paise: '500' }],
  emiMethod: 'reducing',
};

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

  writerId = await createActor(await createRole('manager', [CONFIGURE]), [karnataka]);
  verifierId = await createActor(
    await createRole('accountant', [VERIFY, PERMISSIONS.BRANCH_VIEW]),
    [karnataka, maharashtra],
  );
  viewerId = await createActor(await createRole('viewer', []), [karnataka]);
  otherBranchWriterId = await createActor(await createRole('other-manager', [CONFIGURE]), [
    maharashtra,
  ]);
});

afterEach(async () => {
  cookieStore.clear();
  invalidatePermissionCache();
  await closeDb();
});

/** Render the real page with a database-backed session for the given actor. */
async function loadRulesPage(actorId: string): Promise<ReactElement> {
  cookieStore.set(SESSION_COOKIE_NAME, (await createSession(actorId)).token);
  return RulesPage({ searchParams: Promise.resolve({}) });
}

/** Locate the form action wired to a branch's Verify button and bind a branch. */
function findVerifyAction(
  node: ReactNode,
  label: string,
  branchId: string,
): (() => Promise<void>) | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findVerifyAction(child, label, branchId);
      if (found) {
        return found;
      }
    }
    return undefined;
  }
  if (!isValidElement(node)) {
    return undefined;
  }
  const props = node.props as { action?: unknown; children?: ReactNode };
  if (node.type === 'form' && typeof props.action === 'function') {
    if (renderToStaticMarkup(props.children as ReactNode).includes(label)) {
      const action = props.action as (formData: FormData) => Promise<void>;
      return () => {
        const formData = new FormData();
        formData.set('branchId', branchId);
        return action(formData);
      };
    }
  }
  return findVerifyAction(props.children, label, branchId);
}

describe('financial-rule verification gate', () => {
  it('starts closed with no rules or defaults on a fresh database', async () => {
    expect(await db.select().from(ruleConfigs)).toEqual([]);
    expect(await db.select().from(ruleVerifications)).toEqual([]);
    expect(await getRules()).toBeNull();
    await expect(assertRulesVerified(karnataka)).rejects.toBeInstanceOf(RulesNotVerifiedError);
  });

  it('stays closed after saving until verifyRules is called, then opens', async () => {
    const saved = await saveRules({ ...validRules, branchId: karnataka }, writerId);

    expect(saved).toMatchObject({
      branchId: karnataka,
      savingsRateBps: 600,
      fdRatesBps: [{ tenorMonths: '12', rateBps: '650' }],
      chargeSchedule: [{ code: 'LATE_FEE', paise: '500' }],
      emiMethod: 'reducing',
      verifiedAt: null,
      verifiedBy: null,
    });
    expect(await getRules()).toMatchObject({ id: saved.id });
    await expect(assertRulesVerified(karnataka)).rejects.toBeInstanceOf(RulesNotVerifiedError);

    await verifyRules(verifierId, karnataka);

    await expect(assertRulesVerified(karnataka)).resolves.toBeUndefined();
    expect(await getRules()).toMatchObject({
      id: saved.id,
      verifiedBy: verifierId,
    });
    expect((await getRules())!.verifiedAt).toBeInstanceOf(Date);
    const history = await db.select().from(ruleVerifications);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      configId: saved.id,
      branchId: karnataka,
      verifiedBy: verifierId,
    });
  });

  it('keeps verification per branch: saving one branch never closes another', async () => {
    // 1. Verifying KA leaves MH closed.
    const first = await saveRules({ ...validRules, branchId: karnataka }, writerId);
    await verifyRules(verifierId, karnataka);
    await expect(assertRulesVerified(karnataka)).resolves.toBeUndefined();
    await expect(assertRulesVerified(maharashtra)).rejects.toBeInstanceOf(RulesNotVerifiedError);

    // 2. Saving MH leaves KA verified and MH closed.
    const second = await saveRules(
      { branchId: maharashtra, savingsRateBps: 700 },
      otherBranchWriterId,
    );
    expect(second.id).not.toBe(first.id);
    await expect(assertRulesVerified(karnataka)).resolves.toBeUndefined();
    await expect(assertRulesVerified(maharashtra)).rejects.toBeInstanceOf(RulesNotVerifiedError);

    // 3. Each branch reads its own latest config.
    expect(await getRules(karnataka)).toMatchObject({
      id: first.id,
      verifiedAt: expect.any(Date),
    });
    expect(await getRules(maharashtra)).toMatchObject({ id: second.id, verifiedAt: null });

    // 4. Saving KA again closes KA only; verifying KA reopens KA only.
    await saveRules({ branchId: karnataka, savingsRateBps: 650 }, writerId);
    await expect(assertRulesVerified(karnataka)).rejects.toBeInstanceOf(RulesNotVerifiedError);
    await expect(assertRulesVerified(maharashtra)).rejects.toBeInstanceOf(RulesNotVerifiedError);

    await verifyRules(verifierId, karnataka);
    await expect(assertRulesVerified(karnataka)).resolves.toBeUndefined();
    await expect(assertRulesVerified(maharashtra)).rejects.toBeInstanceOf(RulesNotVerifiedError);

    // 5. Only the two KA verifications were recorded.
    expect(await db.select().from(ruleVerifications)).toHaveLength(2);
  });

  it('reports the latest config and verification state for each requested branch', async () => {
    const ka = await saveRules({ ...validRules, branchId: karnataka }, writerId);
    await verifyRules(verifierId, karnataka);
    const mh = await saveRules({ branchId: maharashtra, savingsRateBps: 700 }, otherBranchWriterId);
    const unknown = randomUUID();

    expect(await listRuleStatuses([karnataka, maharashtra, unknown])).toEqual([
      { branchId: karnataka, config: expect.objectContaining({ id: ka.id }), verified: true },
      { branchId: maharashtra, config: expect.objectContaining({ id: mh.id }), verified: false },
      { branchId: unknown, config: null, verified: false },
    ]);
    expect(await listRuleStatuses([])).toEqual([]);
  });

  it('gates on the requested branch, not the globally newest config', async () => {
    // Only MH is configured and verified; the newest global config is MH.
    await saveRules({ branchId: maharashtra, savingsRateBps: 700 }, otherBranchWriterId);
    await verifyRules(verifierId, maharashtra);

    await expect(assertRulesVerified(maharashtra)).resolves.toBeUndefined();
    await expect(assertRulesVerified(karnataka)).rejects.toBeInstanceOf(RulesNotVerifiedError);
  });

  it('rejects rates above 10000 basis points and non-digit jsonb amounts', async () => {
    await expect(
      saveRules({ ...validRules, branchId: karnataka, savingsRateBps: 10001 }, writerId),
    ).rejects.toBeInstanceOf(ZodError);
    await expect(
      saveRules(
        {
          ...validRules,
          branchId: karnataka,
          fdRatesBps: [{ tenorMonths: '12', rateBps: '10001' }],
        },
        writerId,
      ),
    ).rejects.toBeInstanceOf(ZodError);
    await expect(
      saveRules(
        {
          ...validRules,
          branchId: karnataka,
          chargeSchedule: [{ code: 'LATE_FEE', paise: '1.5' }],
        },
        writerId,
      ),
    ).rejects.toBeInstanceOf(ZodError);

    expect(await db.select().from(ruleConfigs)).toEqual([]);
    expect(await getRules()).toBeNull();
    await expect(assertRulesVerified(karnataka)).rejects.toBeInstanceOf(RulesNotVerifiedError);
  });

  it('normalizes numeric and bigint inputs to the digit strings the database requires', async () => {
    const saved = await saveRules(
      {
        branchId: karnataka,
        fdRatesBps: [{ tenorMonths: 12, rateBps: 650 }],
        chargeSchedule: [{ code: 'LATE_FEE', paise: 500n }],
      },
      writerId,
    );

    expect(saved.fdRatesBps).toEqual([{ tenorMonths: '12', rateBps: '650' }]);
    expect(saved.chargeSchedule).toEqual([{ code: 'LATE_FEE', paise: '500' }]);
    expect((await getRules())!.fdRatesBps).toEqual([{ tenorMonths: '12', rateBps: '650' }]);
    expect(
      rulesSchema.safeParse({
        branchId: karnataka,
        chargeSchedule: [{ code: 'FEE', paise: -5 }],
      }).success,
    ).toBe(false);
  });

  it('requires the right permission and branch access for every mutation', async () => {
    await expect(saveRules({ ...validRules, branchId: karnataka }, viewerId)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(
      saveRules({ ...validRules, branchId: maharashtra }, writerId),
    ).rejects.toBeInstanceOf(ForbiddenError);

    const saved = await saveRules({ ...validRules, branchId: karnataka }, writerId);
    expect(saved).toBeTruthy();
    await expect(verifyRules(viewerId, karnataka)).rejects.toBeInstanceOf(ForbiddenError);
    // Configuring and verifying are separate grants.
    await expect(verifyRules(writerId, karnataka)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(verifyRules(verifierId, karnataka)).resolves.toBeUndefined();

    const logs = await db.select().from(auditLogs);
    expect(logs.map((log) => log.action)).toEqual(['rules.save', 'rules.verify']);
    expect(logs[0]).toMatchObject({
      actorId: writerId,
      branchId: karnataka,
      entityType: 'rule_config',
      entityId: saved.id,
      before: null,
    });
    expect(logs[1]).toMatchObject({
      actorId: verifierId,
      branchId: karnataka,
      entityType: 'rule_config',
      entityId: saved.id,
    });
  });
});

describe('settings/rules page access', () => {
  it('lets a verifier-only actor view the page and reach an enabled Verify action', async () => {
    await saveRules({ ...validRules, branchId: karnataka }, writerId);
    const tree = await loadRulesPage(verifierId);
    const html = renderToStaticMarkup(tree);

    expect(html).toContain('Financial rules');
    expect(html).toContain(
      'Money movement is disabled until the financial rules are configured and verified.',
    );
    const verifyButton = html.match(/<button[^>]*>Verify KA rules<\/button>/)?.[0] ?? '';
    expect(verifyButton).not.toMatch(/\sdisabled(?:=""|\s|>)/);
    expect(html).not.toContain('name="savingsRateBps"');
    expect(findVerifyAction(tree, 'Verify KA rules', karnataka)).toBeTypeOf('function');
  });

  it('shows one card per branch with its own save, verify and verified state', async () => {
    await saveRules({ ...validRules, branchId: karnataka }, writerId);
    await verifyRules(verifierId, karnataka);
    await saveRules({ branchId: maharashtra, savingsRateBps: 700 }, otherBranchWriterId);

    const html = renderToStaticMarkup(await loadRulesPage(verifierId));

    expect(html).toContain('data-testid="rules-branch-KA"');
    expect(html).toContain('data-testid="rules-branch-MH"');
    expect(html).toContain('Verify KA rules');
    expect(html).toContain('Verify MH rules');
    expect(html).toContain('Verified ');
    expect(html).toContain('Saved but not verified.');
    expect(html).toContain('Rules verified for 1 of 2 branches');

    // A verifier cannot configure, so prove the per-branch save controls are
    // uniquely namespaced from a configure-capable render.
    const writerHtml = renderToStaticMarkup(await loadRulesPage(writerId));
    expect(writerHtml).toContain(`id="rules-${karnataka}-savings"`);
  });

  it('reports per-branch verification on the dashboard', async () => {
    await saveRules({ ...validRules, branchId: karnataka }, writerId);
    await verifyRules(verifierId, karnataka);
    await saveRules({ branchId: maharashtra, savingsRateBps: 700 }, otherBranchWriterId);
    cookieStore.set(SESSION_COOKIE_NAME, (await createSession(verifierId)).token);

    const html = renderToStaticMarkup(await HomePage());

    expect(html).toContain('Rules verified for 1 of 2 branches');
    expect(html).toContain('KA');
  });

  it('keeps the Verify action guarded when a configure-only actor invokes it', async () => {
    await saveRules({ ...validRules, branchId: karnataka }, writerId);
    const verifyAction = findVerifyAction(
      await loadRulesPage(verifierId),
      'Verify KA rules',
      karnataka,
    );
    expect(verifyAction).toBeTypeOf('function');

    cookieStore.set(SESSION_COOKIE_NAME, (await createSession(writerId)).token);
    await expect(verifyAction!()).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('refuses the page to an actor with neither rules grant', async () => {
    await expect(loadRulesPage(viewerId)).rejects.toBeInstanceOf(ForbiddenError);
  });
});
