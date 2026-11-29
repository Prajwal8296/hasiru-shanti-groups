import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { lockSession, SESSION_COOKIE_NAME } from '../../../../lib/auth/sessions';

/** Lock the current session and send the browser to the lock screen. */
export async function POST(request: Request): Promise<NextResponse> {
  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  if (token) {
    await lockSession(token);
  }

  return NextResponse.redirect(new URL('/lockscreen', request.url), { status: 303 });
}
