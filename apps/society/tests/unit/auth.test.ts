import { randomUUID } from 'node:crypto';
import { hash as argonHash } from '@node-rs/argon2';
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

import HomePage from '../../src/app/(app)/page';
import { POST as lock } from '../../src/app/api/auth/lock/route';
import { POST as login } from '../../src/app/api/auth/login/route';
import { POST as logout } from '../../src/app/api/auth/logout/route';
import { POST as logoutAll } from '../../src/app/api/auth/logout-all/route';
import { POST as unlock } from '../../src/app/api/auth/unlock/route';
import {
  auditLogs,
  branches,
  db,
  loginAttempts,
  members,
  roles,
  savingAccounts,
  savingSchemes,
  sessions,
  society,
  users,
} from '../../src/db';
import type { Db } from '../../src/db/client';
import { changeUserPassword, seed } from '../../src/db/seed';
import * as passwordModule from '../../src/lib/auth/password';
import {
  DUMMY_PASSWORD_HASH,
  hashPassword,
  verifyPassword,
} from '../../src/lib/auth/password';
import {
  clearLoginFailures,
  clientIp,
  deleteOldLoginAttempts,
  isLoginBlocked,
  LOGIN_EMAIL_MAX_FAILURES,
  resetLoginAttemptPruneSchedule,
  LOGIN_IP_MAX_FAILURES,
  LOGIN_WINDOW_SECONDS,
  recordLoginFailure,
} from '../../src/lib/auth/rate-limit';
import { requireUser } from '../../src/lib/auth/require-user';
import {
  createSession,
  destroySession,
  getSession,
  hashSessionToken,
  resetSessionPruneSchedule,
  lockSession,
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  unlockSession,
} from '../../src/lib/auth/sessions';
import { createTestDb } from '../helpers/db';

let closeDb: () => Promise<void>;

/** The seeded demo admin exists with the password from the environment. */
const DEMO_EMAIL = 'demo@hasirushanti.in';
const DEMO_PASSWORD = process.env.SEED_USER_PASSWORD ?? 'ChangeMe123!';
const TWELVE_HOURS_MS = 12 * 60 * 60 * 1000;

async function insertUser(overrides: Partial<typeof users.$inferInsert> = {}): Promise<typeof users.$inferSelect> {
  const [role] = await db
    .insert(roles)
    .values({ name: `role-${randomUUID()}` })
    .returning();
  const [user] = await db
    .insert(users)
    .values({
      email: 'staff@example.test',
      passwordHash: await hashPassword('correct-horse-battery-staple'),
      name: 'Test Staff',
      roleId: role!.id,
      ...overrides,
    })
    .returning();
  return user!;
}

function jsonLoginRequest(body: unknown): Request {
  return new Request('http://localhost/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function formLoginRequest(fields: Record<string, string>): Request {
  return new Request('http://localhost/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields),
  });
}

async function redirectedTo(action: () => Promise<unknown>): Promise<string | undefined> {
  try {
    await action();
  } catch (error) {
    return (error as Error & { digest?: string }).digest?.split(';')[1];
  }
  return undefined;
}

beforeEach(async () => {
  const test = await createTestDb();
  closeDb = test.close;
  cookieStore.clear();
  resetLoginAttemptPruneSchedule();
  resetSessionPruneSchedule();
});

afterEach(async () => {
  await closeDb();
  cookieStore.clear();
});

describe('password hashing', () => {
  it('never stores the password and verifies it with Argon2id', async () => {
    const password = 'a-strong-passphrase';
    const hash = await hashPassword(password);
    expect(hash).not.toBe(password);
    expect(hash).toMatch(/^\$argon2id\$/);
    expect(await verifyPassword(hash, password)).toBe(true);
    expect(await verifyPassword(hash, 'not-the-password')).toBe(false);
  });

  it('salts each hash and rejects malformed hashes safely', async () => {
    const first = await hashPassword('same-password');
    const second = await hashPassword('same-password');
    expect(first).not.toBe(second);
    expect(await verifyPassword('not-an-argon2-hash', 'same-password')).toBe(false);
  });

  it('verifies using the parameters encoded in the stored hash', async () => {
    // A stronger legacy/upgraded hash must still verify even though the
    // verifier's current policy parameters are different.
    const strongerHash = await argonHash('upgraded-password', {
      memoryCost: 32_768,
      timeCost: 3,
      parallelism: 1,
    });
    expect(await verifyPassword(strongerHash, 'upgraded-password')).toBe(true);
    expect(await verifyPassword(strongerHash, 'wrong-password')).toBe(false);
    expect(await verifyPassword(DUMMY_PASSWORD_HASH, 'hasiru-shanti-dummy-password')).toBe(true);
  });
});

describe('database-backed sessions', () => {
  it('returns a 32+ character token with a 12-hour expiry stored hashed in the database', async () => {
    const user = await insertUser();
    const { token, expiresAt } = await createSession(user.id);

    expect(token.length).toBeGreaterThanOrEqual(32);
    expect(expiresAt.getTime() - Date.now()).toBeGreaterThan(TWELVE_HOURS_MS - 60_000);
    expect(expiresAt.getTime() - Date.now()).toBeLessThan(TWELVE_HOURS_MS + 60_000);

    // Only a digest of the token is stored: a database reader cannot replay it.
    const rows = await db.select().from(sessions);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.token).not.toBe(token);
    expect(rows[0]!.token).toBe(hashSessionToken(token));
    expect(rows[0]!.userId).toBe(user.id);
    expect((await getSession(token))?.userId).toBe(user.id);
  });

  it('ignores expired and unknown tokens and deletes on destroy', async () => {
    const user = await insertUser({ email: 'second@example.test' });
    await db.insert(sessions).values({
      token: hashSessionToken('expired-token'),
      userId: user.id,
      expiresAt: new Date(Date.now() - 1000),
    });
    expect(await getSession('expired-token')).toBeNull();
    expect(await getSession('unknown-token')).toBeNull();

    const { token } = await createSession(user.id);
    await destroySession(token);
    expect(await getSession(token)).toBeNull();
    expect(
      await db.select().from(sessions).where(eq(sessions.token, hashSessionToken(token))),
    ).toHaveLength(0);
  });

  it('prunes expired sessions opportunistically before creating a new one', async () => {
    const user = await insertUser({ email: 'prune@example.test' });
    await db.insert(sessions).values({
      token: hashSessionToken('expired-prune-token'),
      userId: user.id,
      expiresAt: new Date(Date.now() - 1000),
    });

    const { token } = await createSession(user.id);

    expect(
      await db
        .select()
        .from(sessions)
        .where(eq(sessions.token, hashSessionToken('expired-prune-token'))),
    ).toHaveLength(0);
    expect((await getSession(token))?.userId).toBe(user.id);
  });
  it('prunes expired sessions at most once per interval on the sign-in path', async () => {
    const user = await insertUser({ email: 'interval@example.test' });
    const expired = () => ({
      token: hashSessionToken(randomUUID()),
      userId: user.id,
      expiresAt: new Date(Date.now() - 1000),
    });
    await db.insert(sessions).values(expired());
    await createSession(user.id);
    expect(await db.select().from(sessions)).toHaveLength(1); // expired pruned, new kept

    await db.insert(sessions).values(expired());
    await createSession(user.id);
    // Not due again yet: the second expired row survives.
    expect(await db.select().from(sessions)).toHaveLength(3);
  });
});

describe('clientIp', () => {
  it('uses the hop appended by the nearest proxy, not the client-supplied first hop', () => {
    const request = new Request('http://localhost', {
      headers: { 'x-forwarded-for': '6.6.6.6, 10.0.0.2' },
    });
    expect(clientIp(request)).toBe('10.0.0.2');
  });

  it('falls back to x-real-ip when no forwarded chain is present', () => {
    const request = new Request('http://localhost', {
      headers: { 'x-real-ip': '10.0.0.3' },
    });
    expect(clientIp(request)).toBe('10.0.0.3');
  });
});

describe('password rotation revokes sessions', () => {
  it('invalidates every session for the rotated user and leaves other users signed in', async () => {
    await seed(db);
    const [admin] = await db.select().from(users).where(eq(users.email, DEMO_EMAIL));
    const { token: adminToken } = await createSession(admin!.id);
    const other = await insertUser({ email: 'rotation-other@example.test' });
    const { token: otherToken } = await createSession(other.id);

    await changeUserPassword(DEMO_EMAIL, 'Rotated123!', db);

    expect(await getSession(adminToken)).toBeNull();
    expect((await getSession(otherToken))?.userId).toBe(other.id);

    const [rotated] = await db.select().from(users).where(eq(users.email, DEMO_EMAIL));
    expect(await verifyPassword(rotated!.passwordHash, 'Rotated123!')).toBe(true);
    expect(await verifyPassword(rotated!.passwordHash, DEMO_PASSWORD)).toBe(false);
  });
});

describe('requireUser', () => {
  it('returns the user for a valid session cookie', async () => {
    const user = await insertUser();
    const { token } = await createSession(user.id);
    cookieStore.set(SESSION_COOKIE_NAME, token);
    expect((await requireUser()).id).toBe(user.id);
  });

  it('redirects to /login when no cookie is present', async () => {
    expect(await redirectedTo(() => requireUser())).toBe('/login');
  });

  it('redirects to /login for invalid sessions and inactive users', async () => {
    const user = await insertUser({ email: 'inactive@example.test', isActive: false });
    const { token } = await createSession(user.id);
    cookieStore.set(SESSION_COOKIE_NAME, token);
    expect(await redirectedTo(() => requireUser())).toBe('/login');

    await destroySession(token);
    expect(await redirectedTo(() => requireUser())).toBe('/login');
  });
});

describe('POST /api/auth/login', () => {
  it('authenticates the seeded admin, sets an httpOnly session cookie and redirects to /', async () => {
    await seed(db);
    const response = await login(jsonLoginRequest({ email: DEMO_EMAIL, password: DEMO_PASSWORD }));
    expect(response.status).toBe(303);
    expect(new URL(response.headers.get('location')!, 'http://localhost').pathname).toBe('/');

    const cookie = response.cookies.get(SESSION_COOKIE_NAME)!;
    expect(cookie).toBeDefined();
    expect(cookie.httpOnly).toBe(true);
    expect(cookie.sameSite).toBe('lax');
    expect(cookie.path).toBe('/');
    expect(cookie.maxAge).toBe(SESSION_TTL_SECONDS);
    expect(cookie.secure).toBe(process.env.NODE_ENV === 'production');
    expect(await getSession(cookie.value)).not.toBeNull();

    const [admin] = await db.select().from(users).where(eq(users.email, DEMO_EMAIL));
    expect(admin!.lastLoginAt).not.toBeNull();
  });

  it('redirects with a host-agnostic relative location', async () => {
    await seed(db);
    const response = await login(jsonLoginRequest({ email: DEMO_EMAIL, password: DEMO_PASSWORD }));
    // An absolute location built from request.url pins the browser to the
    // origin Next thinks it runs on (localhost in dev), which drops the
    // host-scoped session cookie whenever the app is reached by another host.
    expect(response.headers.get('location')).toBe('/');
  });

  it('rejects a wrong password without creating a session', async () => {
    await seed(db);
    const response = await login(jsonLoginRequest({ email: DEMO_EMAIL, password: 'wrong-password' }));
    expect(response.status).toBe(401);
    expect(response.cookies.get(SESSION_COOKIE_NAME)).toBeUndefined();
    expect(await db.select().from(sessions)).toHaveLength(0);
  });

  it('runs Argon2 against a fixed dummy hash for unknown and inactive emails', async () => {
    await seed(db);
    await insertUser({ email: 'inactive-login@example.test', isActive: false });
    const verifySpy = vi.spyOn(passwordModule, 'verifyPassword');

    try {
      const unknown = await login(
        jsonLoginRequest({ email: 'nobody@example.test', password: 'wrong-password' }),
      );
      const inactive = await login(
        jsonLoginRequest({ email: 'inactive-login@example.test', password: 'wrong-password' }),
      );
      const known = await login(
        jsonLoginRequest({ email: DEMO_EMAIL, password: 'wrong-password' }),
      );

      expect([unknown.status, inactive.status, known.status]).toEqual([401, 401, 401]);
      expect(verifySpy).toHaveBeenCalledTimes(3);
      // No user-enumeration shortcut: every failure performs a verification.
      expect(verifySpy.mock.calls[0]![0]).toBe(DUMMY_PASSWORD_HASH);
      expect(verifySpy.mock.calls[1]![0]).toBe(DUMMY_PASSWORD_HASH);
      expect(verifySpy.mock.calls[2]![0]).not.toBe(DUMMY_PASSWORD_HASH);
      expect(verifySpy.mock.calls[2]![0]).toMatch(/^\$argon2id\$/);
      expect(await db.select().from(sessions)).toHaveLength(0);
    } finally {
      verifySpy.mockRestore();
    }
  });

  it('accepts native form submissions from the login page', async () => {
    await seed(db);
    const response = await login(formLoginRequest({ email: DEMO_EMAIL, password: DEMO_PASSWORD }));
    expect(response.status).toBe(303);
    expect(new URL(response.headers.get('location')!, 'http://localhost').pathname).toBe('/');
    expect(response.cookies.get(SESSION_COOKIE_NAME)?.httpOnly).toBe(true);
  });

  it('redirects a failed form login back to /login with an error', async () => {
    await seed(db);
    const response = await login(formLoginRequest({ email: DEMO_EMAIL, password: 'wrong-password' }));
    expect(response.status).toBe(303);
    expect(new URL(response.headers.get('location')!, 'http://localhost').pathname).toBe('/login');
    expect(response.cookies.get(SESSION_COOKIE_NAME)).toBeUndefined();
  });

  it('returns 429 before Argon2 runs once a known email is locked', async () => {
    await seed(db);
    const verifySpy = vi.spyOn(passwordModule, 'verifyPassword');
    try {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const response = await login(
          jsonLoginRequest({ email: DEMO_EMAIL, password: 'wrong-password' }),
        );
        expect(response.status).toBe(401);
      }

      const blocked = await login(
        jsonLoginRequest({ email: DEMO_EMAIL, password: 'wrong-password' }),
      );
      expect(blocked.status).toBe(429);
      expect(blocked.headers.get('retry-after')).toBe(String(LOGIN_WINDOW_SECONDS));
      // The blocked attempt never reaches the expensive password check.
      expect(verifySpy).toHaveBeenCalledTimes(5);
    } finally {
      verifySpy.mockRestore();
    }
  });

  it('throttles an unknown email exactly like a known one', async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await login(
        jsonLoginRequest({ email: 'nobody@example.test', password: 'wrong-password' }),
      );
      expect(response.status).toBe(401);
    }

    const blocked = await login(
      jsonLoginRequest({ email: 'nobody@example.test', password: 'wrong-password' }),
    );
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('retry-after')).toBe(String(LOGIN_WINDOW_SECONDS));
    expect((await blocked.json()).error).toBe(
      'Too many failed sign-in attempts. Try again later.',
    );
  });

  it('redirects a locked form post to /login?error=locked', async () => {
    await seed(db);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await login(formLoginRequest({ email: DEMO_EMAIL, password: 'wrong-password' }));
    }

    const response = await login(
      formLoginRequest({ email: DEMO_EMAIL, password: 'wrong-password' }),
    );
    expect(response.status).toBe(303);
    const location = new URL(response.headers.get('location')!, 'http://localhost');
    expect(location.pathname).toBe('/login');
    expect(location.searchParams.get('error')).toBe('locked');
  });

  it('clears the email failures after a successful sign-in', async () => {
    await seed(db);
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const response = await login(
        jsonLoginRequest({ email: DEMO_EMAIL, password: 'wrong-password' }),
      );
      expect(response.status).toBe(401);
    }

    const success = await login(
      jsonLoginRequest({ email: DEMO_EMAIL, password: DEMO_PASSWORD }),
    );
    expect(success.status).toBe(303);
    expect(success.cookies.get(SESSION_COOKIE_NAME)).toBeDefined();

    const remaining = await db
      .select()
      .from(loginAttempts)
      .where(eq(loginAttempts.email, DEMO_EMAIL));
    expect(remaining).toHaveLength(0);
  });
});

describe('login throttling', () => {
  it('blocks a shared ip only at the ip threshold, not below it', async () => {
    const ip = '203.0.113.9';
    for (let attempt = 0; attempt < LOGIN_IP_MAX_FAILURES - 1; attempt += 1) {
      await recordLoginFailure(`user-${attempt}@example.test`, ip);
    }
    expect(await isLoginBlocked('fresh@example.test', ip)).toBe(false);

    await recordLoginFailure('user-last@example.test', ip);
    expect(await isLoginBlocked('fresh@example.test', ip)).toBe(true);
  });

  it('prunes old login attempts at most once per interval', async () => {
    const stale = () => ({
      email: `${randomUUID()}@example.test`,
      failedAt: new Date(Date.now() - 25 * 60 * 60 * 1000),
    });
    await db.insert(loginAttempts).values(stale());
    await recordLoginFailure('first@example.test');
    expect(await db.select().from(loginAttempts)).toHaveLength(1); // stale pruned, new kept

    await db.insert(loginAttempts).values(stale());
    await recordLoginFailure('second@example.test');
    // Not due again yet: the second stale row survives.
    expect(await db.select().from(loginAttempts)).toHaveLength(3);
  });

  it('deletes attempts older than 24 hours and keeps fresh ones', async () => {
    const now = new Date();
    await db.insert(loginAttempts).values([
      {
        email: 'old@example.test',
        failedAt: new Date(now.getTime() - 25 * 60 * 60 * 1000),
      },
      { email: 'fresh@example.test', failedAt: now },
    ]);

    expect(await deleteOldLoginAttempts(now)).toBe(1);
    const remaining = await db.select().from(loginAttempts);
    expect(remaining).toHaveLength(1);
    expect(remaining[0]!.email).toBe('fresh@example.test');
  });

  it('writes exactly one audit row when a seeded user locks out', async () => {
    await seed(db);
    const [admin] = await db.select().from(users).where(eq(users.email, DEMO_EMAIL));
    const [branch] = await db.select().from(branches).where(eq(branches.code, 'KA'));

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await recordLoginFailure(DEMO_EMAIL);
    }

    const locked = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, 'auth.login_locked'));
    expect(locked).toHaveLength(1);
    expect(locked[0]).toMatchObject({
      action: 'auth.login_locked',
      actorId: admin!.id,
      entityType: 'user',
      entityId: admin!.id,
      branchId: branch!.id,
    });
  });

  it('writes no audit row for an unknown email', async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await recordLoginFailure('ghost@example.test');
    }

    expect(await db.select().from(auditLogs)).toHaveLength(0);
  });

  it('clearLoginFailures removes only the email rows, not the ip rows', async () => {
    const ip = '198.51.100.4';
    await recordLoginFailure('someone-else@example.test', ip);
    await recordLoginFailure(DEMO_EMAIL, ip);

    await clearLoginFailures(DEMO_EMAIL);

    const remaining = await db.select().from(loginAttempts);
    expect(remaining.map((row) => row.email)).toEqual(['someone-else@example.test']);
  });
});

describe('POST /api/auth/logout', () => {
  it('destroys the session and clears the cookie before returning to /login', async () => {
    const user = await insertUser();
    const { token } = await createSession(user.id);
    cookieStore.set(SESSION_COOKIE_NAME, token);

    const response = await logout(new Request('http://localhost/api/auth/logout', { method: 'POST' }));
    expect(response.status).toBe(303);
    expect(new URL(response.headers.get('location')!, 'http://localhost').pathname).toBe('/login');
    expect(response.cookies.get(SESSION_COOKIE_NAME)?.maxAge).toBe(0);
    expect(await getSession(token)).toBeNull();
  });
});

describe('POST /api/auth/logout-all', () => {
  it('revokes every session for the signed-in user and leaves other users signed in', async () => {
    const userA = await insertUser({ email: 'logout-all-a@example.test' });
    const userB = await insertUser({ email: 'logout-all-b@example.test' });
    const firstA = await createSession(userA.id);
    const secondA = await createSession(userA.id);
    const sessionB = await createSession(userB.id);
    cookieStore.set(SESSION_COOKIE_NAME, firstA.token);

    const response = await logoutAll(
      new Request('http://localhost/api/auth/logout-all', { method: 'POST' }),
    );

    expect(response.status).toBe(303);
    expect(new URL(response.headers.get('location')!, 'http://localhost').pathname).toBe('/login');
    const cookie = response.cookies.get(SESSION_COOKIE_NAME)!;
    expect(cookie.maxAge).toBe(0);
    expect(cookie.httpOnly).toBe(true);
    expect(cookie.sameSite).toBe('lax');
    expect(cookie.path).toBe('/');

    expect(await db.select().from(sessions).where(eq(sessions.userId, userA.id))).toHaveLength(0);
    expect(await getSession(secondA.token)).toBeNull();
    expect((await getSession(sessionB.token))?.userId).toBe(userB.id);
  });

  it('clears the cookie and redirects even without a live session', async () => {
    const response = await logoutAll(
      new Request('http://localhost/api/auth/logout-all', { method: 'POST' }),
    );

    expect(response.status).toBe(303);
    expect(new URL(response.headers.get('location')!, 'http://localhost').pathname).toBe('/login');
    expect(response.cookies.get(SESSION_COOKIE_NAME)?.maxAge).toBe(0);
  });
});

/** Native form and JSON unlock requests, independent of any email field. */
function unlockRequest(password: string, json = false): Request {
  const headers = json
    ? { 'content-type': 'application/json' }
    : { 'content-type': 'application/x-www-form-urlencoded' };
  return new Request('http://localhost/api/auth/unlock', {
    method: 'POST',
    headers,
    body: json
      ? JSON.stringify({ password })
      : new URLSearchParams({ password }),
  });
}

const lockRequest = () => new Request('http://localhost/api/auth/lock', { method: 'POST' });

describe('session lock screen', () => {
  async function signedInAdmin(): Promise<{ token: string; adminId: string }> {
    await seed(db);
    const response = await login(
      jsonLoginRequest({ email: DEMO_EMAIL, password: DEMO_PASSWORD }),
    );
    const token = response.cookies.get(SESSION_COOKIE_NAME)!.value;
    cookieStore.set(SESSION_COOKIE_NAME, token);
    const [admin] = await db.select().from(users).where(eq(users.email, DEMO_EMAIL));
    return { token, adminId: admin!.id };
  }

  it('locks only the current session, blocks app routes and audits the lock', async () => {
    const { token, adminId } = await signedInAdmin();
    const response = await lock(lockRequest());

    expect(response.status).toBe(303);
    expect(new URL(response.headers.get('location')!, 'http://localhost').pathname).toBe(
      '/lockscreen',
    );
    const session = await getSession(token);
    expect(session?.lockedAt).toBeInstanceOf(Date);
    expect(session?.lockedBy).toBe(adminId);
    expect(await redirectedTo(() => requireUser())).toBe('/lockscreen');
    // The real dashboard uses requireUser, so a trip to "/" cannot unlock it.
    expect(await redirectedTo(() => HomePage())).toBe('/lockscreen');
    expect((await getSession(token))?.lockedAt).not.toBeNull();
    // The lock screen itself can still identify the user.
    expect((await requireUser({ allowLocked: true })).id).toBe(adminId);

    const logs = await db.select().from(auditLogs);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      action: 'session.lock',
      entityType: 'session',
      entityId: session!.id,
      actorId: adminId,
    });
  });

  it('rejects a wrong password without unlocking or minting another session', async () => {
    const { token } = await signedInAdmin();
    expect(await lockSession(token)).toBe(true);
    const sessionsBefore = await db.select().from(sessions);

    const form = await unlock(unlockRequest('wrong-password'));
    expect(form.status).toBe(303);
    expect(new URL(form.headers.get('location')!, 'http://localhost').pathname).toBe('/lockscreen');
    expect(form.headers.get('location')).toContain('error=invalid');

    const json = await unlock(unlockRequest('wrong-password', true));
    expect(json.status).toBe(401);
    expect((await getSession(token))?.lockedAt).toBeInstanceOf(Date);
    expect(await redirectedTo(() => requireUser())).toBe('/lockscreen');
    expect(await db.select().from(sessions)).toEqual(sessionsBefore);
    expect((await db.select().from(auditLogs)).map((log) => log.action)).toEqual(['session.lock']);
  });

  it('unlocks the same session with the current user password and audits it', async () => {
    const { token, adminId } = await signedInAdmin();
    expect(await lockSession(token)).toBe(true);
    const sessionsBefore = await db.select().from(sessions);

    const response = await unlock(unlockRequest(DEMO_PASSWORD));
    expect(response.status).toBe(303);
    expect(new URL(response.headers.get('location')!, 'http://localhost').pathname).toBe('/');

    expect((await getSession(token))?.lockedAt).toBeNull();
    expect((await requireUser()).id).toBe(adminId);
    // No second session was created by the unlock: the same token is still in
    // the database, just with the lock flag cleared.
    expect((await db.select().from(sessions)).map((row) => row.token)).toEqual(
      sessionsBefore.map((row) => row.token),
    );
    expect((await db.select().from(auditLogs)).map((log) => log.action)).toEqual([
      'session.lock',
      'session.unlock',
    ]);
  });

  it('does not unlock when the password belongs to a different user', async () => {
    const { token } = await signedInAdmin();
    expect(await lockSession(token)).toBe(true);
    const other = await insertUser({ email: 'other@example.test' });

    expect(await unlockSession(token, 'correct-horse-battery-staple')).toBe('invalid-password');
    expect(other.id).toBeTruthy();
    expect((await getSession(token))?.lockedAt).toBeInstanceOf(Date);
  });

  it('refuses further attempts after repeated wrong passwords, even the right one', async () => {
    const { token } = await signedInAdmin();
    expect(await lockSession(token)).toBe(true);
    for (let attempt = 0; attempt < LOGIN_EMAIL_MAX_FAILURES; attempt += 1) {
      expect(await unlockSession(token, 'wrong-password')).toBe('invalid-password');
    }

    expect(await unlockSession(token, DEMO_PASSWORD)).toBe('invalid-password');
    expect((await getSession(token))?.lockedAt).toBeInstanceOf(Date);
  });
});

describe('dashboard savings count', () => {
  it('shows the live account count derived from listAccounts for the session actor', async () => {
    await seed(db);
    const response = await login(
      jsonLoginRequest({ email: DEMO_EMAIL, password: DEMO_PASSWORD }),
    );
    cookieStore.set(
      SESSION_COOKIE_NAME,
      response.cookies.get(SESSION_COOKIE_NAME)!.value,
    );

    const [branch] = await db.select().from(branches).where(eq(branches.code, 'KA'));
    const [tenant] = await db.select().from(society);
    const [member] = await db
      .insert(members)
      .values({
        branchId: branch!.id,
        // seed() already created KA-000001; keep this fixture independent of it.
        memberNo: 'KA-000099',
        name: 'Savings member',
        enrollDate: '2026-01-01',
        mobile: '9876543210',
      })
      .returning();
    const [scheme] = await db
      .insert(savingSchemes)
      .values({
        societyId: tenant!.id,
        branchId: branch!.id,
        code: 'REG',
        name: 'Regular',
        rateBps: 500,
      })
      .returning();
    await db.insert(savingAccounts).values([
      {
        branchId: branch!.id,
        memberId: member!.id,
        schemeId: scheme!.id,
        accountNo: 'KA-000099',
        status: 'active',
        balancePaise: 0n,
        openedOn: '2026-01-01',
      },
      {
        branchId: branch!.id,
        memberId: member!.id,
        schemeId: scheme!.id,
        accountNo: 'KA-000100',
        status: 'active',
        balancePaise: 0n,
        openedOn: '2026-01-01',
      },
    ]);

    const html = renderToStaticMarkup(await HomePage());
    expect(html).toContain('data-testid="dashboard-savings-account-count"');
    expect(html).toMatch(/data-testid="dashboard-savings-account-count"[^>]*>2</);
  });
});
