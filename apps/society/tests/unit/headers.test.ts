import { describe, expect, it } from 'vitest';
import config from '../../next.config';
import { contentSecurityPolicy, securityHeaders } from '../../src/lib/security-headers';

const BASE_HEADERS = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  {
    key: 'Permissions-Policy',
    value: 'camera=(), microphone=(), geolocation=()',
  },
];

function headerValue(headers: { key: string; value: string }[], key: string) {
  return headers.find((rule) => rule.key === key)?.value;
}

describe('securityHeaders (static response headers)', () => {
  const headers = securityHeaders(true);

  it('returns the base security headers in order', () => {
    expect(headers.map((rule) => rule.key)).toEqual([
      ...BASE_HEADERS.map((rule) => rule.key),
      'Strict-Transport-Security',
    ]);
  });

  it('enables HSTS in production', () => {
    expect(headerValue(headers, 'Strict-Transport-Security')).toBe(
      'max-age=31536000; includeSubDomains',
    );
  });
});

describe('securityHeaders outside production', () => {
  const headers = securityHeaders(false);

  it('omits HSTS outside production', () => {
    expect(headerValue(headers, 'Strict-Transport-Security')).toBeUndefined();
    expect(headers.map((rule) => rule.key)).not.toContain('Strict-Transport-Security');
  });

  it('still sets every base header', () => {
    for (const rule of BASE_HEADERS) {
      expect(headerValue(headers, rule.key)).toBe(rule.value);
    }
  });
});

describe('contentSecurityPolicy', () => {
  it('builds a production policy that permits only nonce-hashed scripts', () => {
    const csp = contentSecurityPolicy('n-0abc=', true);
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self' 'nonce-n-0abc=' 'strict-dynamic'");
    expect(csp).toContain("style-src 'self' 'nonce-n-0abc='");
    expect(csp).toContain('img-src');
    expect(csp).toContain('font-src');
    expect(csp).toContain("connect-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("form-action 'self'");
    expect(csp).not.toContain("'unsafe-inline'");
    expect(csp).not.toContain("'unsafe-eval'");
  });

  it('adds React dev tooling exceptions only outside production', () => {
    const production = contentSecurityPolicy('n-0abc=', true);
    const development = contentSecurityPolicy('n-0abc=', false);
    expect(production).not.toContain("'unsafe-eval'");
    expect(production).not.toContain("'unsafe-inline'");
    expect(development).toContain("'unsafe-eval'");
    expect(development).toContain("'unsafe-inline'");
  });
});

describe('next.config headers()', () => {
  it('applies the static security headers to every route', async () => {
    const rules = await config.headers!();
    expect(rules).toHaveLength(1);
    expect(rules[0]?.source).toBe('/(.*)');
    expect(rules[0]?.headers).toEqual(securityHeaders(false));
  });
});
