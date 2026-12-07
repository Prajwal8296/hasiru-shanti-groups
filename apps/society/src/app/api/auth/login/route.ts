import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { db } from '../../../../db/client';
import { users } from '../../../../db/schema';
import { DUMMY_PASSWORD_HASH, verifyPassword } from '../../../../lib/auth/password';
import {
  clearLoginFailures,
  clientIp,
  isLoginBlocked,
  LOGIN_WINDOW_SECONDS,
  recordLoginFailure,
} from '../../../../lib/auth/rate-limit';
import {
  createSession,
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
} from '../../../../lib/auth/sessions';

const loginSchema = z.object({
  email: z.email(),
  password: z.string().min(1),
});

async function readBody(request: Request): Promise<unknown> {
  const contentType = request.headers.get('content-type') ?? '';
  try {
    if (contentType.includes('application/json')) {
      return await request.json();
    }
    if (
      contentType.includes('application/x-www-form-urlencoded') ||
      contentType.includes('multipart/form-data')
    ) {
      return Object.fromEntries(await request.formData());
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Relative Location header: the browser resolves it against the request's own
 * origin, so a session cookie set for the host the user actually reached is
 * never lost to a redirect at a different one.
 */
function redirectTo(path: string): NextResponse {
  return new NextResponse(null, { status: 303, headers: { location: path } });
}

/** Email/password sign-in for both JSON clients and the native login form. */
export async function POST(request: Request): Promise<NextResponse> {
  const parsed = loginSchema.safeParse(await readBody(request));
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid email or password' }, { status: 401 });
  }

  const email = parsed.data.email.trim().toLowerCase();
  const ip = clientIp(request);
  const isForm = (request.headers.get('content-type') ?? '').includes('form');

  // Throttle before the user lookup and Argon2 so a locked account or shared
  // IP pays almost nothing, and the response never reveals whether the email
  // exists.
  if (await isLoginBlocked(email, ip)) {
    return isForm
      ? redirectTo('/login?error=locked')
      : NextResponse.json(
          { error: 'Too many failed sign-in attempts. Try again later.' },
          {
            status: 429,
            headers: { 'Retry-After': String(LOGIN_WINDOW_SECONDS) },
          },
        );
  }

  const [user] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  const storedHash = user?.isActive ? user.passwordHash : DUMMY_PASSWORD_HASH;
  const passwordMatches = await verifyPassword(storedHash, parsed.data.password);
  if (!user || !user.isActive || !passwordMatches) {
    await recordLoginFailure(email, ip);
    return isForm
      ? redirectTo('/login?error=invalid')
      : NextResponse.json({ error: 'Invalid email or password' }, { status: 401 });
  }

  await clearLoginFailures(email);
  const { token, expiresAt } = await createSession(user.id);
  await db
    .update(users)
    .set({ lastLoginAt: new Date(), updatedAt: new Date() })
    .where(eq(users.id, user.id));

  const response = redirectTo('/');
  response.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_TTL_SECONDS,
    expires: expiresAt,
  });
  return response;
}
