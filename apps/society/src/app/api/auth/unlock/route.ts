import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { SESSION_COOKIE_NAME, unlockSession } from '../../../../lib/auth/sessions';

const unlockSchema = z.object({ password: z.string().min(1) });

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

/**
 * Re-enter the CURRENT user's password to clear this session's lock. This is
 * deliberately not `/api/auth/login`: it cannot be used to sign in as anyone
 * else or to mint a second session.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const parsed = unlockSchema.safeParse(await readBody(request));
  if (!parsed.success) {
    return NextResponse.json({ error: 'Password is required' }, { status: 400 });
  }

  const isForm = (request.headers.get('content-type') ?? '').includes('form');
  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  const result = token ? await unlockSession(token, parsed.data.password) : 'unavailable';

  if (result === 'unlocked') {
    return redirectTo('/', request);
  }
  if (result === 'invalid-password') {
    return isForm
      ? redirectTo('/lockscreen?error=invalid', request)
      : NextResponse.json({ error: 'Invalid password' }, { status: 401 });
  }
  return isForm
    ? redirectTo('/login', request)
    : NextResponse.json({ error: 'No locked session' }, { status: 401 });
}
