import { and, eq } from 'drizzle-orm';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { db } from '../../db/client';
import { users, type User } from '../../db/schema';
import { refreshAccess } from '../rbac/permissions';
import { getSession, SESSION_COOKIE_NAME } from './sessions';

export type { User } from '../../db/schema';

/**
 * Current signed-in, active user; unauthenticated visitors go to /login and a
 * locked session goes to /lockscreen. Only the lock screen itself may opt out
 * of the lock redirect via `allowLocked`.
 */
export async function requireUser(options: { allowLocked?: boolean } = {}): Promise<User> {
  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  if (!token) {
    redirect('/login');
  }

  const session = await getSession(token);
  if (!session) {
    redirect('/login');
  }
  if (session.lockedAt !== null && options.allowLocked !== true) {
    redirect('/lockscreen');
  }

  const [user] = await db
    .select()
    .from(users)
    .where(and(eq(users.id, session.userId), eq(users.isActive, true)))
    .limit(1);
  if (!user) {
    redirect('/login');
  }
  // Prime the synchronous role/branch guards from server-side data.
  await refreshAccess(user);
  return user;
}
