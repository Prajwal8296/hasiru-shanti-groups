import { and, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import {
  branches,
  db,
  ruleConfigs,
  ruleVerifications,
  type Db,
} from '../../db';
import { appendAudit } from '../audit';
import { authorizeActor } from '../rbac/authorize';
import { assertBranchAccess } from '../rbac/guards';
import { PERMISSIONS } from '../rbac/permissions';
import { rulesSchema, type RuleConfig, type SaveRulesInput } from './schema';

export { rulesSchema, type RuleConfig, type RulesInput, type SaveRulesInput } from './schema';

/** Thrown by every money-moving path until a saved rule config is verified. */
export class RulesNotVerifiedError extends Error {
  constructor(message = 'Financial rules are not verified; money movement is disabled') {
    super(message);
    this.name = 'RulesNotVerifiedError';
  }
}

export class RulesNotFoundError extends Error {
  constructor(message = 'No financial rules have been saved') {
    super(message);
    this.name = 'RulesNotFoundError';
  }
}

/**
 * The most recently saved config, optionally for one branch. Saves clear
 * verification only for the branch they touch, so each branch's latest row is
 * the one that can open that branch's gate. Ties are broken deterministically
 * by id.
 */
async function latestConfig(tx: Db = db, branchId?: string): Promise<RuleConfig | undefined> {
  const rows =
    branchId === undefined
      ? await tx
          .select()
          .from(ruleConfigs)
          .orderBy(desc(ruleConfigs.updatedAt), desc(ruleConfigs.createdAt), desc(ruleConfigs.id))
          .limit(1)
      : await tx
          .select()
          .from(ruleConfigs)
          .where(eq(ruleConfigs.branchId, branchId))
          .orderBy(desc(ruleConfigs.updatedAt), desc(ruleConfigs.createdAt), desc(ruleConfigs.id))
          .limit(1);
  return rows[0];
}

/** Fixed advisory-lock key serializes saves and verification across sessions. */
async function lockRules(tx: Db): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(742913)`);
}

/** Latest saved rules for a branch, or the global latest when omitted. */
export async function getRules(branchId?: string): Promise<RuleConfig | null> {
  return (await latestConfig(db, branchId)) ?? null;
}

export type BranchRuleStatus = {
  branchId: string;
  config: RuleConfig | null;
  verified: boolean;
};

/**
 * Latest config and verification state for each requested branch, in the same
 * order as the input. One DISTINCT ON query returns at most one row per branch.
 */
export async function listRuleStatuses(
  branchIds: readonly string[],
): Promise<BranchRuleStatus[]> {
  if (branchIds.length === 0) {
    return [];
  }
  const rows = await db
    .selectDistinctOn([ruleConfigs.branchId])
    .from(ruleConfigs)
    .where(inArray(ruleConfigs.branchId, [...branchIds]))
    .orderBy(
      ruleConfigs.branchId,
      desc(ruleConfigs.updatedAt),
      desc(ruleConfigs.createdAt),
      desc(ruleConfigs.id),
    );
  const byBranch = new Map(rows.map((row) => [row.branchId, row]));
  return branchIds.map((branchId) => {
    const config = byBranch.get(branchId) ?? null;
    return { branchId, config, verified: config?.verifiedAt != null };
  });
}

/**
 * The go-live gate: fail closed until this branch's current config has been
 * verified. A verified config saved for another branch must never unlock money
 * movement here.
 */
export async function assertRulesVerified(branchId: string): Promise<void> {
  await db.transaction(async (tx) => assertRulesVerifiedInTx(tx, branchId));
}

/**
 * Transaction-scoped variant for the ledger: the same advisory lock used by
 * saves and verification serializes the check with config changes, and the
 * config is read from the supplied transaction so the gate observes the same
 * committed state as the posting that follows it. Must be called before any
 * write in the posting/reversal transaction.
 */
export async function assertRulesVerifiedInTx(tx: Db, branchId: string): Promise<void> {
  await lockRules(tx);
  const [config] = await tx
    .select()
    .from(ruleConfigs)
    .where(and(eq(ruleConfigs.branchId, branchId), isNotNull(ruleConfigs.verifiedAt)))
    .orderBy(desc(ruleConfigs.updatedAt), desc(ruleConfigs.createdAt), desc(ruleConfigs.id))
    .limit(1);
  if (!config) {
    throw new RulesNotVerifiedError();
  }
}

/**
 * Save a new rule config and immediately invalidate every earlier verification.
 * There are no defaults: omitted rates stay null and the gate remains closed.
 */
export async function saveRules(input: SaveRulesInput, actorId: string): Promise<RuleConfig> {
  const data = rulesSchema.parse(input);
  const actor = await authorizeActor(actorId, PERMISSIONS.RULES_CONFIGURE);
  assertBranchAccess(actor, data.branchId);

  return db.transaction(async (tx) => {
    await lockRules(tx);
    const [branch] = await tx
      .select({ id: branches.id })
      .from(branches)
      .where(eq(branches.id, data.branchId))
      .limit(1);
    if (!branch) {
      throw new Error(`Branch not found: ${data.branchId}`);
    }

    await tx
      .update(ruleConfigs)
      .set({ verifiedAt: null, verifiedBy: null })
      .where(and(eq(ruleConfigs.branchId, data.branchId), isNotNull(ruleConfigs.verifiedAt)));

    const [created] = await tx
      .insert(ruleConfigs)
      .values({
        branchId: data.branchId,
        savingsRateBps: data.savingsRateBps ?? null,
        fdRatesBps: data.fdRatesBps ?? null,
        rdRateBps: data.rdRateBps ?? null,
        penaltyBps: data.penaltyBps ?? null,
        chargeSchedule: data.chargeSchedule ?? null,
        emiMethod: data.emiMethod ?? null,
        verifiedAt: null,
        verifiedBy: null,
      })
      .returning();
    if (!created) {
      throw new Error('Rule config insert did not return a row');
    }

    await appendAudit(
      {
        actorId: actor.id,
        branchId: created.branchId,
        action: 'rules.save',
        entityType: 'rule_config',
        entityId: created.id,
        before: null,
        after: created,
      },
      tx,
    );
    return created;
  });
}

/**
 * Verify the current config for one branch. The verification row is
 * append-only; a later save for that branch invalidates the config and closes
 * the gate again until this is repeated.
 */
export async function verifyRules(actorId: string, branchId: string): Promise<void> {
  const actor = await authorizeActor(actorId, PERMISSIONS.RULES_VERIFY);

  await db.transaction(async (tx) => {
    await lockRules(tx);
    const config = await latestConfig(tx, branchId);
    if (!config) {
      throw new RulesNotFoundError();
    }
    assertBranchAccess(actor, config.branchId);

    const verifiedAt = new Date();
    const [verified] = await tx
      .update(ruleConfigs)
      .set({ verifiedAt, verifiedBy: actor.id, updatedAt: verifiedAt })
      .where(eq(ruleConfigs.id, config.id))
      .returning();
    if (!verified) {
      throw new RulesNotFoundError(`Rule config not found: ${config.id}`);
    }
    // A save that committed while this transaction ran must win.
    const current = await latestConfig(tx, branchId);
    if (!current || current.id !== verified.id) {
      throw new RulesNotVerifiedError('Rules changed during verification; verify the new rules');
    }

    await tx.insert(ruleVerifications).values({
      configId: verified.id,
      branchId: verified.branchId,
      verifiedBy: actor.id,
      verifiedAt,
    });
    await appendAudit(
      {
        actorId: actor.id,
        branchId: verified.branchId,
        action: 'rules.verify',
        entityType: 'rule_config',
        entityId: verified.id,
        before: { verifiedAt: config.verifiedAt, verifiedBy: config.verifiedBy },
        after: { verifiedAt, verifiedBy: actor.id },
      },
      tx,
    );
  });
}
