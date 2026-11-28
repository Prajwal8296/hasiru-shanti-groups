import { randomBytes } from 'node:crypto';
import { and, eq, gt } from 'drizzle-orm';
import { db } from '../../db/client';
import { sessions, type Session } from '../../db/schema';

export type { Session } from '../../db/schema';

/** Name of the httpOnly cookie holding the opaque session token. */
export const SESSION_COOKIE_NAME = 'society_session';

/** Sessions live for 12 hours; the cookie expires with the database row. */
export const SESSION_TTL_SECONDS = 12 * 60 * 60;

/** Create a database-backed session with a cryptographically random token. */
export async function createSession(
  userId: string,
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000);
  await db.insert(sessions).values({ token, userId, expiresAt });
  return { token, expiresAt };
}

/** Return the live session for a token, or null if unknown or expired. */
export async function getSession(token: string): Promise<Session | null> {
  const [session] = await db
    .select()
    .from(sessions)
    .where(and(eq(sessions.token, token), gt(sessions.expiresAt, new Date())))
    .limit(1);
  return session ?? null;
}

/** Delete a session; safe to call for an unknown token. */
export async function destroySession(token: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.token, token));
}
