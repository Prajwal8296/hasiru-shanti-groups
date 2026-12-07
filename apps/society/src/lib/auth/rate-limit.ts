import { and, count, eq, gte, lt } from 'drizzle-orm';
import { db } from '../../db/client';
import { loginAttempts, userBranches, users } from '../../db/schema';
import { appendAudit } from '../audit';

/** A single account may fail this many times inside the window. */
export const LOGIN_EMAIL_MAX_FAILURES = 5;
/** A shared source address may fail this many times inside the window. */
export const LOGIN_IP_MAX_FAILURES = 20;
export const LOGIN_WINDOW_MINUTES = 15;
export const LOGIN_WINDOW_SECONDS = LOGIN_WINDOW_MINUTES * 60;

const WINDOW_MS = LOGIN_WINDOW_SECONDS * 1000;
const RETENTION_MS = 24 * 60 * 60 * 1000;

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * The hop appended by the nearest proxy, falling back to x-real-ip. The first
 * hop of x-forwarded-for is client-supplied and must never key a rate limit:
 * a caller could rotate it to dodge the IP threshold.
 */
export function clientIp(request: Request): string | undefined {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    const hops = forwarded
      .split(',')
      .map((hop) => hop.trim())
      .filter(Boolean);
    const nearest = hops.at(-1);
    if (nearest) {
      return nearest;
    }
  }
  const real = request.headers.get('x-real-ip')?.trim();
  return real ? real : undefined;
}

async function countEmailFailures(email: string, since: Date): Promise<number> {
  const [row] = await db
    .select({ value: count() })
    .from(loginAttempts)
    .where(and(eq(loginAttempts.email, email), gte(loginAttempts.failedAt, since)));
  return Number(row?.value ?? 0);
}

async function countIpFailures(ip: string, since: Date): Promise<number> {
  const [row] = await db
    .select({ value: count() })
    .from(loginAttempts)
    .where(and(eq(loginAttempts.ip, ip), gte(loginAttempts.failedAt, since)));
  return Number(row?.value ?? 0);
}

/** Blocked when the email or, if supplied, the source IP has hit its limit. */
export async function isLoginBlocked(email: string, ip?: string): Promise<boolean> {
  const since = new Date(Date.now() - WINDOW_MS);
  const normalized = normalizeEmail(email);
  if ((await countEmailFailures(normalized, since)) >= LOGIN_EMAIL_MAX_FAILURES) {
    return true;
  }
  if (ip && (await countIpFailures(ip, since)) >= LOGIN_IP_MAX_FAILURES) {
    return true;
  }
  return false;
}

/**
 * Record one failed attempt, prune anything past retention, and report whether
 * the account has just reached its limit. The transition is audited only when
 * the email belongs to a user with a branch; otherwise no actor exists.
 */
export async function recordLoginFailure(
  email: string,
  ip?: string,
): Promise<{ locked: boolean }> {
  const now = new Date();
  const normalized = normalizeEmail(email);
  await db.insert(loginAttempts).values({ email: normalized, ip: ip ?? null });
  await pruneLoginAttemptsIfDue(now);

  const failures = await countEmailFailures(normalized, new Date(now.getTime() - WINDOW_MS));
  const locked = failures >= LOGIN_EMAIL_MAX_FAILURES;

  if (failures === LOGIN_EMAIL_MAX_FAILURES) {
    const [user] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, normalized))
      .limit(1);
    if (user) {
      const [link] = await db
        .select({ branchId: userBranches.branchId })
        .from(userBranches)
        .where(eq(userBranches.userId, user.id))
        .limit(1);
      if (link) {
        await appendAudit({
          actorId: user.id,
          branchId: link.branchId,
          action: 'auth.login_locked',
          entityType: 'user',
          entityId: user.id,
          before: { failedAttempts: failures - 1 },
          after: { failedAttempts: failures, windowMinutes: LOGIN_WINDOW_MINUTES },
        });
      }
    }
  }

  return { locked };
}

/** A successful sign-in clears this email only, never another account's IP. */
export async function clearLoginFailures(email: string): Promise<void> {
  await db.delete(loginAttempts).where(eq(loginAttempts.email, normalizeEmail(email)));
}

/** Remove rows past the 24-hour retention window; returns how many went. */
export async function deleteOldLoginAttempts(now: Date = new Date()): Promise<number> {
  const deleted = await db
    .delete(loginAttempts)
    .where(lt(loginAttempts.failedAt, new Date(now.getTime() - RETENTION_MS)))
    .returning({ id: loginAttempts.id });
  return deleted.length;
}

/** Pruning cadence on the failure path: at most once per hour. */
const PRUNE_INTERVAL_MS = 60 * 60 * 1000;
let lastLoginAttemptPruneAt = 0;

/** Test hook: forget the last prune time so the next call prunes again. */
export function resetLoginAttemptPruneSchedule(): void {
  lastLoginAttemptPruneAt = 0;
}

async function pruneLoginAttemptsIfDue(now: Date): Promise<void> {
  if (now.getTime() - lastLoginAttemptPruneAt < PRUNE_INTERVAL_MS) {
    return;
  }
  lastLoginAttemptPruneAt = now.getTime();
  await deleteOldLoginAttempts(now);
}
