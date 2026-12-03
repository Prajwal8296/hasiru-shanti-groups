import { afterEach, describe, expect, it } from 'vitest';
import { databasePoolOptions } from '../../src/db/client';

const url = 'postgresql://society:secret@db.internal:5432/society';

const defaults = {
  connectionString: url,
  max: 10,
  connectionTimeoutMillis: 5_000,
  idleTimeoutMillis: 30_000,
  statement_timeout: 30_000,
  query_timeout: 30_000,
  application_name: 'society-erp',
};

describe('databasePoolOptions', () => {
  const originalDatabaseUrl = process.env.DATABASE_URL;

  afterEach(() => {
    if (originalDatabaseUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = originalDatabaseUrl;
    }
  });

  it('returns the exact default options for an empty environment', () => {
    expect(databasePoolOptions(url, {})).toEqual(defaults);
  });

  it('preserves the URL verbatim', () => {
    expect(databasePoolOptions(url, {}).connectionString).toBe(url);
  });

  it('requires TLS when DATABASE_SSL is require', () => {
    const options = databasePoolOptions(url, { DATABASE_SSL: 'require' });
    expect(options.ssl).toEqual({ rejectUnauthorized: true });
  });

  it('accepts a self-signed certificate only when explicitly allowed', () => {
    const options = databasePoolOptions(url, {
      DATABASE_SSL: 'require',
      DATABASE_SSL_REJECT_UNAUTHORIZED: 'false',
    });
    expect(options.ssl).toEqual({ rejectUnauthorized: false });
  });

  it('omits the ssl key entirely without DATABASE_SSL', () => {
    const options = databasePoolOptions(url, {
      DATABASE_SSL_REJECT_UNAUTHORIZED: 'false',
    });
    expect(options).not.toHaveProperty('ssl');
  });

  it('uses DATABASE_POOL_MAX when it is a positive integer', () => {
    expect(databasePoolOptions(url, { DATABASE_POOL_MAX: '25' }).max).toBe(25);
  });

  it.each(['0', '-2', '2.5', 'abc', ''])(
    'falls back to 10 for invalid DATABASE_POOL_MAX %j',
    (value) => {
      expect(databasePoolOptions(url, { DATABASE_POOL_MAX: value }).max).toBe(10);
    },
  );

  it('does not read DATABASE_URL or open a connection when building options', () => {
    process.env.DATABASE_URL = 'postgresql://should-not-be-read/nowhere';
    expect(() => databasePoolOptions(url, {})).not.toThrow();
    expect(databasePoolOptions(url, {}).connectionString).toBe(url);
  });
});
