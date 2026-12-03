import { describe, expect, it } from 'vitest';
import config from '../../next.config';
import { securityHeaders } from '../../src/lib/security-headers';

const PRODUCTION_CSP =
  "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'self'; object-src 'none'";

const NON_PRODUCTION_CSP =
  "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ws: wss:; form-action 'self'; frame-ancestors 'none'; base-uri 'self'; object-src 'none'";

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

describe('securityHeaders in production', () => {
  const headers = securityHeaders(true);

  it('returns every header in the documented order', () => {
    expect(headers.map((rule) => rule.key)).toEqual([
      'Content-Security-Policy',
      ...BASE_HEADERS.map((rule) => rule.key),
      'Strict-Transport-Security',
    ]);
  });

  it('sets the production CSP without unsafe-eval', () => {
    expect(headerValue(headers, 'Content-Security-Policy')).toBe(
      PRODUCTION_CSP,
    );
    expect(
      headerValue(headers, 'Content-Security-Policy'),
    ).not.toContain("'unsafe-eval'");
  });

  it('sets every base header to its exact value', () => {
    for (const rule of BASE_HEADERS) {
      expect(headerValue(headers, rule.key)).toBe(rule.value);
    }
  });

  it('enables HSTS', () => {
    expect(headerValue(headers, 'Strict-Transport-Security')).toBe(
      'max-age=31536000; includeSubDomains',
    );
  });
});

describe('securityHeaders outside production', () => {
  const headers = securityHeaders(false);

  it('omits HSTS', () => {
    expect(headerValue(headers, 'Strict-Transport-Security')).toBeUndefined();
    expect(headers.map((rule) => rule.key)).not.toContain(
      'Strict-Transport-Security',
    );
  });

  it('relaxes CSP for the dev server and HMR', () => {
    const csp = headerValue(headers, 'Content-Security-Policy');
    expect(csp).toBe(NON_PRODUCTION_CSP);
    expect(csp).toContain("'unsafe-eval'");
    expect(csp).toContain("connect-src 'self' ws: wss:");
  });

  it('still sets every base header', () => {
    for (const rule of BASE_HEADERS) {
      expect(headerValue(headers, rule.key)).toBe(rule.value);
    }
  });
});

describe('CSP hardening directives', () => {
  for (const isProduction of [true, false]) {
    const csp = headerValue(
      securityHeaders(isProduction),
      'Content-Security-Policy',
    );

    it(`blocks framing, objects and base hijacking (production=${isProduction})`, () => {
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).toContain("object-src 'none'");
      expect(csp).toContain("base-uri 'self'");
      expect(csp).toContain("form-action 'self'");
    });

    it(`sets X-Frame-Options to DENY (production=${isProduction})`, () => {
      expect(
        headerValue(securityHeaders(isProduction), 'X-Frame-Options'),
      ).toBe('DENY');
    });
  }
});

describe('next.config headers()', () => {
  it('applies the security headers to every route', async () => {
    const rules = await config.headers!();
    expect(rules).toHaveLength(1);
    expect(rules[0]?.source).toBe('/(.*)');
    expect(rules[0]?.headers).toEqual(securityHeaders(false));
  });
});
