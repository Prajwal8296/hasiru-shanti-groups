import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import {
  getSession,
  revokeUserSessions,
  SESSION_COOKIE_NAME,
} from '../../../../lib/auth/sessions';

/** Revoke every session for the current user, clear the cookie and return to /login. */
export async function POST(request: Request): Promise<NextResponse> {
  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  if (token) {
    const session = await getSession(token);
    if (session) {
      await revokeUserSessions(session.userId);
    }
  }

  const response = new NextResponse(null, { status: 303, headers: { location: '/login' } });
  response.cookies.set(SESSION_COOKIE_NAME, '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
  return response;
}
