import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { contentSecurityPolicy } from './lib/security-headers';

/**
 * Per-request nonce + Content-Security-Policy. The `middleware` convention was
 * renamed to `proxy` in this Next.js version; see
 * node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/proxy.md
 * for the authoritative guide.
 */
export function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  const csp = contentSecurityPolicy(nonce, process.env.NODE_ENV === 'production');

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', csp);

  const response = NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  });
  response.headers.set('Content-Security-Policy', csp);

  return response;
}

export const config = {
  // Skip API routes, framework assets and favicons: the policy applies to
  // document responses only.
  matcher: ['/((?!api|_next/static|_next/image|favicon.ico).*)'],
};
