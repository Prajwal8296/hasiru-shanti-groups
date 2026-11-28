import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { db } from '../../../../db/client';
import { users } from '../../../../db/schema';
import { DUMMY_PASSWORD_HASH, verifyPassword } from '../../../../lib/auth/password';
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

function redirectTo(path: string, request: Request): NextResponse {
  return NextResponse.redirect(new URL(path, request.url), { status: 303 });
}

/** Email/password sign-in for both JSON clients and the native login form. */
export async function POST(request: Request): Promise<NextResponse> {
  const parsed = loginSchema.safeParse(await readBody(request));
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid email or password' }, { status: 401 });
  }

  const email = parsed.data.email.trim().toLowerCase();
  const [user] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  const storedHash = user?.isActive ? user.passwordHash : DUMMY_PASSWORD_HASH;
  const passwordMatches = await verifyPassword(storedHash, parsed.data.password);
  if (!user || !user.isActive || !passwordMatches) {
    const isForm = (request.headers.get('content-type') ?? '').includes('form');
    return isForm
      ? redirectTo('/login?error=invalid', request)
      : NextResponse.json({ error: 'Invalid email or password' }, { status: 401 });
  }

  const { token, expiresAt } = await createSession(user.id);
  await db
    .update(users)
    .set({ lastLoginAt: new Date(), updatedAt: new Date() })
    .where(eq(users.id, user.id));

  const response = redirectTo('/', request);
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
