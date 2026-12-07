import { asc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  db,
  form15Records,
  members,
  minors,
  shareCertificates,
  shareHoldings,
  shareTransfers,
  type Db,
} from '../../db';
import { appendAudit } from '../audit';
import { isUniqueViolation } from '../db/errors';
import { ensureLedgerAccountInTx, postEntriesInTx } from '../ledger/service';
import { getMember } from '../members/service';
import { authorizeActor, scopedBranchIds } from '../rbac/authorize';
import { assertBranchAccess } from '../rbac/guards';
import { PERMISSIONS, type Permission } from '../rbac/permissions';
import { assertTxAccess } from '../rbac/tx-access';
import { assertRulesVerifiedInTx } from '../rules/gate';

/**
 * Minors, share records and Form 15 declarations are append-only: the service
 * exposes inserts and reads only. The database also rejects UPDATE/DELETE on
 * these tables, so no future caller can rewrite history through a back door.
 */

const optionalText = (max: number) => z.string().trim().max(max).nullish();
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the YYYY-MM-DD date format');

/** Service inputs carry integer paise; forms convert rupees with displayToPaise. */
const paiseSchema = z
  .union([
    z.bigint().refine((value) => value >= 0n, 'Amount cannot be negative'),
    z.string().regex(/^\d+$/, 'Use integer paise'),
  ])
  .transform((value) => BigInt(value));
const optionalPaiseSchema = paiseSchema.nullish().transform((value) => value ?? null);

/** Fixed ledger accounts for a cash share purchase; seeded per branch. */
const CASH_ACCOUNT = { code: 'CASH', name: 'Cash', type: 'asset' } as const;
const SHARE_CAPITAL_ACCOUNT = {
  code: 'SHARE_CAPITAL',
  name: 'Member share capital',
  type: 'equity',
} as const;

export const minorSchema = z.object({
  memberId: z.uuid(),
  name: z.string().trim().min(1, 'Name is required').max(120),
  dateOfBirth: dateSchema.nullish(),
  relation: optionalText(80),
});

export const shareHoldingSchema = z.object({
  memberId: z.uuid(),
  shares: z.number().int().positive('Shares must be a positive whole number'),
  faceValuePaise: paiseSchema.refine((value) => value > 0n, 'Face value must be positive'),
});

export const shareCertificateSchema = z.object({
  memberId: z.uuid(),
  certificateNo: z.string().trim().min(1, 'Certificate number is required').max(64),
  shares: z.number().int().positive('Shares must be a positive whole number'),
});

export const shareTransferSchema = z.object({
  fromMemberId: z.uuid(),
  toMemberId: z.uuid(),
  shares: z.number().int().positive('Shares must be a positive whole number'),
  reason: optionalText(500),
});

export const form15Schema = z.object({
  memberId: z.uuid(),
  financialYear: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}$/, 'Use the YYYY-YY financial year format'),
  formType: z.enum(['15G', '15H']),
  declaredAmountPaise: optionalPaiseSchema,
});

export type CreateMinorInput = z.input<typeof minorSchema>;
export type RecordShareHoldingInput = z.input<typeof shareHoldingSchema>;
export type IssueShareCertificateInput = z.input<typeof shareCertificateSchema>;
export type RecordShareTransferInput = z.input<typeof shareTransferSchema>;
export type RecordForm15Input = z.input<typeof form15Schema>;

export type Minor = typeof minors.$inferSelect;
export type ShareHolding = typeof shareHoldings.$inferSelect;
export type ShareCertificate = typeof shareCertificates.$inferSelect;
export type ShareTransfer = typeof shareTransfers.$inferSelect;
export type Form15Record = typeof form15Records.$inferSelect;

export class DuplicateCertificateNoError extends Error {
  constructor(certificateNo: string) {
    super(`Certificate number already exists: ${certificateNo}`);
    this.name = 'DuplicateCertificateNoError';
  }
}

export class InsufficientSharesError extends Error {
  constructor(memberId: string, available: number, requested: number) {
    super(`Member holds ${available} shares; ${requested} requested: ${memberId}`);
    this.name = 'InsufficientSharesError';
  }
}

function paiseString(value: bigint | null): string | null {
  return value === null ? null : value.toString();
}

/**
 * Resolve a member before any write. getMember re-checks the actor and refuses
 * records outside its branch scope; the record's branch is always taken from
 * that member, never from form input.
 */
async function linkedMember(memberId: string, actorId: string, permission: Permission) {
  const member = await getMember(memberId, actorId, permission);
  const actor = await authorizeActor(actorId, permission);
  assertBranchAccess(actor, member.branchId);
  return member;
}

/** Authorize once, then let each caller build its own typed, scoped query. */
async function listRows<T>(
  actorId: string,
  select: (scope: string[] | undefined) => Promise<T[]>,
): Promise<T[]> {
  const actor = await authorizeActor(actorId, PERMISSIONS.MEMBER_VIEW);
  const scope = scopedBranchIds(actor);
  if (scope && scope.length === 0) {
    return [];
  }
  return select(scope);
}

export function listMinors(actorId: string): Promise<Minor[]> {
  return listRows(actorId, async (scope) =>
    db
      .select()
      .from(minors)
      .where(scope ? inArray(minors.branchId, scope) : undefined)
      .orderBy(asc(minors.createdAt)),
  );
}

export function listShareHoldings(actorId: string): Promise<ShareHolding[]> {
  return listRows(actorId, async (scope) =>
    db
      .select()
      .from(shareHoldings)
      .where(scope ? inArray(shareHoldings.branchId, scope) : undefined)
      .orderBy(asc(shareHoldings.createdAt)),
  );
}

export function listShareCertificates(actorId: string): Promise<ShareCertificate[]> {
  return listRows(actorId, async (scope) =>
    db
      .select()
      .from(shareCertificates)
      .where(scope ? inArray(shareCertificates.branchId, scope) : undefined)
      .orderBy(asc(shareCertificates.createdAt)),
  );
}

export function listShareTransfers(actorId: string): Promise<ShareTransfer[]> {
  return listRows(actorId, async (scope) =>
    db
      .select()
      .from(shareTransfers)
      .where(scope ? inArray(shareTransfers.branchId, scope) : undefined)
      .orderBy(asc(shareTransfers.createdAt)),
  );
}

export function listForm15Records(actorId: string): Promise<Form15Record[]> {
  return listRows(actorId, async (scope) =>
    db
      .select()
      .from(form15Records)
      .where(scope ? inArray(form15Records.branchId, scope) : undefined)
      .orderBy(asc(form15Records.createdAt)),
  );
}

export async function createMinor(input: CreateMinorInput, actorId: string): Promise<Minor> {
  const data = minorSchema.parse(input);
  const member = await linkedMember(data.memberId, actorId, PERMISSIONS.MEMBER_CREATE);
  const actor = await authorizeActor(actorId, PERMISSIONS.MEMBER_CREATE);

  return db.transaction(async (tx) => {
    const [created] = await tx
      .insert(minors)
      .values({
        branchId: member.branchId,
        memberId: member.id,
        name: data.name,
        dateOfBirth: data.dateOfBirth ?? null,
        relation: data.relation ?? null,
      })
      .returning();
    if (!created) {
      throw new Error('Minor insert did not return a row');
    }
    await appendAudit(
      {
        actorId: actor.id,
        branchId: created.branchId,
        action: 'minor.create',
        entityType: 'minor',
        entityId: created.id,
        before: null,
        after: {
          memberId: created.memberId,
          name: created.name,
          dateOfBirth: created.dateOfBirth,
          relation: created.relation,
        },
      },
      tx,
    );
    return created;
  });
}

/** Shares a member currently holds: allotments minus transfers out plus transfers in. */
export async function memberShareBalanceInTx(tx: Db, memberId: string): Promise<number> {
  const [held] = await tx
    .select({ total: sql<string>`coalesce(sum(${shareHoldings.shares}), 0)` })
    .from(shareHoldings)
    .where(eq(shareHoldings.memberId, memberId));
  const [transferredOut] = await tx
    .select({ total: sql<string>`coalesce(sum(${shareTransfers.shares}), 0)` })
    .from(shareTransfers)
    .where(eq(shareTransfers.fromMemberId, memberId));
  const [transferredIn] = await tx
    .select({ total: sql<string>`coalesce(sum(${shareTransfers.shares}), 0)` })
    .from(shareTransfers)
    .where(eq(shareTransfers.toMemberId, memberId));

  return (
    Number(held?.total ?? 0) -
    Number(transferredOut?.total ?? 0) +
    Number(transferredIn?.total ?? 0)
  );
}

export async function recordShareHolding(
  input: RecordShareHoldingInput,
  actorId: string,
): Promise<ShareHolding> {
  const data = shareHoldingSchema.parse(input);
  const member = await linkedMember(data.memberId, actorId, PERMISSIONS.MEMBER_CREATE);
  const actor = await authorizeActor(actorId, PERMISSIONS.MEMBER_CREATE);
  const amountPaise = BigInt(data.shares) * data.faceValuePaise;

  return db.transaction(async (tx) => {
    // A cash share purchase moves money: re-authorize from the transaction's
    // rows, pass the branch go-live gate, then post the voucher before the
    // holding row so the register and the books reconcile.
    await assertTxAccess(tx, actor.id, PERMISSIONS.MEMBER_CREATE, member.branchId);
    await assertRulesVerifiedInTx(tx, member.branchId);
    const cash = await ensureLedgerAccountInTx(tx, member.branchId, CASH_ACCOUNT);
    const shareCapital = await ensureLedgerAccountInTx(
      tx,
      member.branchId,
      SHARE_CAPITAL_ACCOUNT,
    );
    const { voucherId } = await postEntriesInTx(tx, {
      branchId: member.branchId,
      memo: `Share purchase ${member.memberNo}: ${data.shares} share(s)`.slice(0, 500),
      actorId: actor.id,
      entries: [
        { accountId: cash.id, direction: 'debit', paise: amountPaise },
        { accountId: shareCapital.id, direction: 'credit', paise: amountPaise },
      ],
    });

    const [created] = await tx
      .insert(shareHoldings)
      .values({
        branchId: member.branchId,
        memberId: member.id,
        shares: data.shares,
        faceValuePaise: data.faceValuePaise,
        amountPaise,
        voucherId,
      })
      .returning();
    if (!created) {
      throw new Error('Share holding insert did not return a row');
    }
    await appendAudit(
      {
        actorId: actor.id,
        branchId: created.branchId,
        action: 'share_holding.record',
        entityType: 'share_holding',
        entityId: created.id,
        before: null,
        after: {
          memberId: created.memberId,
          shares: created.shares,
          faceValuePaise: paiseString(created.faceValuePaise),
          amountPaise: paiseString(created.amountPaise),
          voucherId,
        },
      },
      tx,
    );
    return created;
  });
}

export async function issueShareCertificate(
  input: IssueShareCertificateInput,
  actorId: string,
): Promise<ShareCertificate> {
  const data = shareCertificateSchema.parse(input);
  const member = await linkedMember(data.memberId, actorId, PERMISSIONS.MEMBER_CREATE);
  const actor = await authorizeActor(actorId, PERMISSIONS.MEMBER_CREATE);

  return db.transaction(async (tx) => {
    // Lock the member row first: two concurrent issuances would otherwise both
    // read the same available shares and each pass the check below.
    const [locked] = await tx
      .select({ id: members.id })
      .from(members)
      .where(eq(members.id, member.id))
      .for('update');
    if (!locked) {
      throw new Error(`Member not found: ${member.id}`);
    }
    const available = await memberShareBalanceInTx(tx, member.id);
    if (data.shares > available) {
      throw new InsufficientSharesError(member.id, available, data.shares);
    }

    const [duplicate] = await tx
      .select({ id: shareCertificates.id })
      .from(shareCertificates)
      .where(eq(shareCertificates.certificateNo, data.certificateNo))
      .limit(1);
    if (duplicate) {
      throw new DuplicateCertificateNoError(data.certificateNo);
    }
    let created: ShareCertificate | undefined;
    try {
      [created] = await tx
        .insert(shareCertificates)
        .values({
          branchId: member.branchId,
          memberId: member.id,
          certificateNo: data.certificateNo,
          shares: data.shares,
        })
        .returning();
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new DuplicateCertificateNoError(data.certificateNo);
      }
      throw error;
    }
    if (!created) {
      throw new Error('Share certificate insert did not return a row');
    }
    await appendAudit(
      {
        actorId: actor.id,
        branchId: created.branchId,
        action: 'share_certificate.issue',
        entityType: 'share_certificate',
        entityId: created.id,
        before: null,
        after: {
          memberId: created.memberId,
          certificateNo: created.certificateNo,
          shares: created.shares,
          issuedAt: created.issuedAt.toISOString(),
        },
      },
      tx,
    );
    return created;
  });
}

export async function recordShareTransfer(
  input: RecordShareTransferInput,
  actorId: string,
): Promise<ShareTransfer> {
  const data = shareTransferSchema.parse(input);
  if (data.fromMemberId === data.toMemberId) {
    throw new Error('Transfer must be between two different members');
  }
  const from = await linkedMember(data.fromMemberId, actorId, PERMISSIONS.MEMBER_CREATE);
  const to = await linkedMember(data.toMemberId, actorId, PERMISSIONS.MEMBER_CREATE);
  if (from.branchId !== to.branchId) {
    throw new Error('Transfer members must belong to the same branch');
  }
  const actor = await authorizeActor(actorId, PERMISSIONS.MEMBER_CREATE);

  return db.transaction(async (tx) => {
    const [locked] = await tx
      .select({ id: members.id })
      .from(members)
      .where(eq(members.id, from.id))
      .for('update');
    if (!locked) {
      throw new Error(`Member not found: ${from.id}`);
    }
    const available = await memberShareBalanceInTx(tx, from.id);
    if (data.shares > available) {
      throw new InsufficientSharesError(from.id, available, data.shares);
    }

    const [created] = await tx
      .insert(shareTransfers)
      .values({
        branchId: from.branchId,
        fromMemberId: from.id,
        toMemberId: to.id,
        shares: data.shares,
        reason: data.reason ?? null,
      })
      .returning();
    if (!created) {
      throw new Error('Share transfer insert did not return a row');
    }
    await appendAudit(
      {
        actorId: actor.id,
        branchId: created.branchId,
        action: 'share_transfer.record',
        entityType: 'share_transfer',
        entityId: created.id,
        before: null,
        after: {
          fromMemberId: created.fromMemberId,
          toMemberId: created.toMemberId,
          shares: created.shares,
          reason: created.reason,
        },
      },
      tx,
    );
    return created;
  });
}

export async function recordForm15(
  input: RecordForm15Input,
  actorId: string,
): Promise<Form15Record> {
  const data = form15Schema.parse(input);
  const member = await linkedMember(data.memberId, actorId, PERMISSIONS.MEMBER_CREATE);
  const actor = await authorizeActor(actorId, PERMISSIONS.MEMBER_CREATE);

  return db.transaction(async (tx) => {
    const [created] = await tx
      .insert(form15Records)
      .values({
        branchId: member.branchId,
        memberId: member.id,
        financialYear: data.financialYear,
        formType: data.formType,
        declaredAmountPaise: data.declaredAmountPaise,
      })
      .returning();
    if (!created) {
      throw new Error('Form 15 insert did not return a row');
    }
    await appendAudit(
      {
        actorId: actor.id,
        branchId: created.branchId,
        action: 'form15.record',
        entityType: 'form15',
        entityId: created.id,
        before: null,
        after: {
          memberId: created.memberId,
          financialYear: created.financialYear,
          formType: created.formType,
          declaredAmountPaise: paiseString(created.declaredAmountPaise),
        },
      },
      tx,
    );
    return created;
  });
}
