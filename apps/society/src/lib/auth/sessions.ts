import { createHash, randomBytes } from 'node:crypto';
import { and, eq, gt, isNotNull, isNull, lte } from 'drizzle-orm';
import { db, type Db } from '../../db/client';
import { branches, sessions, userBranches, users, type Session } from '../../db/schema';
import { appendAudit } from '../audit';
import { isLoginBlocked, recordLoginFailure } from './rate-limit';
import { verifyPassword } from './password';

export type { Session } from '../../db/schema';

/** Name of the httpOnly cookie holding the opaque session token. */
export const SESSION_COOKIE_NAME = 'society_session';

/** Sessions live for 12 hours; the cookie expires with the database row. */
export const SESSION_TTL_SECONDS = 12 * 60 * 60;

/**
 * Only a digest of the token is stored. A database reader (backup, SQL bug or
 * DBA) therefore cannot replay a live session, and the raw token exists only
 * in the httpOnly cookie.
 */
export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token).digest('base64url');
}

/** Create a database-backed session with a cryptographically random token. */
export async function createSession(
  userId: string,
): Promise<{ token: string; expiresAt: Date }> {
  await pruneExpiredSessionsIfDue();
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000);
  await db.insert(sessions).values({ token: hashSessionToken(token), userId, expiresAt });
  return { token, expiresAt };
}

/** Return the live session for a token, or null if unknown or expired. */
export async function getSession(token: string): Promise<Session | null> {
  const [session] = await db
    .select()
    .from(sessions)
    .where(
      and(eq(sessions.token, hashSessionToken(token)), gt(sessions.expiresAt, new Date())),
    )
    .limit(1);
  return session ?? null;
}

/** Delete a session; safe to call for an unknown token. */
export async function destroySession(token: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.token, hashSessionToken(token)));
}

/** Delete every session belonging to a user and return how many were revoked. */
export async function revokeUserSessions(userId: string, tx: Db = db): Promise<number> {
  const revoked = await tx
    .delete(sessions)
    .where(eq(sessions.userId, userId))
    .returning({ id: sessions.id });
  return revoked.length;
}

/** Delete sessions whose expiry has passed and return how many were pruned. */
export async function deleteExpiredSessions(now: Date = new Date()): Promise<number> {
  const pruned = await db
    .delete(sessions)
    .where(lte(sessions.expiresAt, now))
    .returning({ id: sessions.id });
  return pruned.length;
}

/** Pruning cadence on hot paths: at most once per hour, not every request. */
const PRUNE_INTERVAL_MS = 60 * 60 * 1000;
let lastSessionPruneAt = 0;

/** Test hook: forget the last prune time so the next call prunes again. */
export function resetSessionPruneSchedule(): void {
  lastSessionPruneAt = 0;
}

async function pruneExpiredSessionsIfDue(now: Date = new Date()): Promise<void> {
  if (now.getTime() - lastSessionPruneAt < PRUNE_INTERVAL_MS) {
    return;
  }
  lastSessionPruneAt = now.getTime();
  await deleteExpiredSessions(now);
}

/** Audit rows require a branch; use the user's first branch, then any branch. */
async function auditBranch(tx: Db, userId: string): Promise<string> {
  const [link] = await tx
    .select({ branchId: userBranches.branchId })
    .from(userBranches)
    .where(eq(userBranches.userId, userId))
    .limit(1);
  if (link) {
    return link.branchId;
  }
  const [branch] = await tx.select({ id: branches.id }).from(branches).limit(1);
  if (!branch) {
    throw new Error('A branch must exist before a session can be locked');
  }
  return branch.id;
}

/**
 * Mark THIS session locked. No new session is created and no other device is
 * affected; the cookie stays valid but application routes redirect to the lock
 * screen while `locked_at` is set.
 */
export async function lockSession(token: string): Promise<boolean> {
  const session = await getSession(token);
  if (!session || session.lockedAt !== null) {
    return false;
  }

  const lockedAt = new Date();
  await db.transaction(async (tx) => {
    await tx
      .update(sessions)
      .set({ lockedAt, lockedBy: session.userId })
      .where(and(eq(sessions.id, session.id), isNull(sessions.lockedAt)));
    await appendAudit(
      {
        actorId: session.userId,
        branchId: await auditBranch(tx, session.userId),
        action: 'session.lock',
        entityType: 'session',
        entityId: session.id,
        before: { lockedAt: null },
        after: { lockedAt: lockedAt.toISOString() },
      },
      tx,
    );
  });
  return true;
}

export type UnlockResult = 'unlocked' | 'invalid-password' | 'unavailable';

/**
 * Verify the CURRENT session user's password and clear the lock on that same
 * session. A wrong password changes nothing: no new session, no cleared flag,
 * no audit row. Never accepts an email from the browser.
 */
export async function unlockSession(token: string, password: string): Promise<UnlockResult> {
  const session = await getSession(token);
  if (!session || session.lockedAt === null) {
    return 'unavailable';
  }

  const [user] = await db
    .select()
    .from(users)
    .where(and(eq(users.id, session.userId), eq(users.isActive, true)))
    .limit(1);
  if (!user) {
    return 'unavailable';
  }
  // The lock screen must not become an unthrottled password oracle: share the
  // login failure window keyed by the account's email.
  if (await isLoginBlocked(user.email)) {
    return 'invalid-password';
  }
  if (!(await verifyPassword(user.passwordHash, password))) {
    await recordLoginFailure(user.email);
    return 'invalid-password';
  }

  await db.transaction(async (tx) => {
    await tx
      .update(sessions)
      .set({ lockedAt: null, lockedBy: null })
      .where(and(eq(sessions.id, session.id), isNotNull(sessions.lockedAt)));
    await appendAudit(
      {
        actorId: user.id,
        branchId: await auditBranch(tx, user.id),
        action: 'session.unlock',
        entityType: 'session',
        entityId: session.id,
        before: { lockedAt: session.lockedAt!.toISOString() },
        after: { lockedAt: null },
      },
      tx,
    );
  });
  return 'unlocked';
}
