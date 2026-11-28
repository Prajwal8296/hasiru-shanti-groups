import { randomUUID } from 'node:crypto';
import { hash as argonHash } from '@node-rs/argon2';
import { eq } from 'drizzle-orm';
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

import { POST as login } from '../../src/app/api/auth/login/route';
import { POST as logout } from '../../src/app/api/auth/logout/route';
import { db, roles, sessions, users } from '../../src/db';
import type { Db } from '../../src/db/client';
import { seed } from '../../src/db/seed';
import * as passwordModule from '../../src/lib/auth/password';
import {
  DUMMY_PASSWORD_HASH,
  hashPassword,
  verifyPassword,
} from '../../src/lib/auth/password';
import { requireUser } from '../../src/lib/auth/require-user';
import {
  createSession,
  destroySession,
  getSession,
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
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
  it('returns a 32+ character token with a 12-hour expiry stored in the database', async () => {
    const user = await insertUser();
    const { token, expiresAt } = await createSession(user.id);

    expect(token.length).toBeGreaterThanOrEqual(32);
    expect(expiresAt.getTime() - Date.now()).toBeGreaterThan(TWELVE_HOURS_MS - 60_000);
    expect(expiresAt.getTime() - Date.now()).toBeLessThan(TWELVE_HOURS_MS + 60_000);

    const rows = await db.select().from(sessions).where(eq(sessions.token, token));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.userId).toBe(user.id);
    expect((await getSession(token))?.userId).toBe(user.id);
  });

  it('ignores expired and unknown tokens and deletes on destroy', async () => {
    const user = await insertUser({ email: 'second@example.test' });
    await db.insert(sessions).values({
      token: 'expired-token',
      userId: user.id,
      expiresAt: new Date(Date.now() - 1000),
    });
    expect(await getSession('expired-token')).toBeNull();
    expect(await getSession('unknown-token')).toBeNull();

    const { token } = await createSession(user.id);
    await destroySession(token);
    expect(await getSession(token)).toBeNull();
    expect(await db.select().from(sessions).where(eq(sessions.token, token))).toHaveLength(0);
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
