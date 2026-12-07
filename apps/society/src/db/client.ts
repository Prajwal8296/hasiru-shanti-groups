import { drizzle } from 'drizzle-orm/node-postgres';
import type { PgDatabase } from 'drizzle-orm/pg-core';
import { Pool, type PoolConfig } from 'pg';
import * as schema from './schema';

/**
 * Connection options shared by the runtime pool and the migration pool.
 * Timeouts bound a hung query; TLS is opt-in via DATABASE_SSL=require so a
 * local socket or a URL-embedded sslmode keeps working unchanged.
 */
export function databasePoolOptions(
  url: string,
  env: Record<string, string | undefined> = process.env,
): PoolConfig {
  const parsedMax = Number(env.DATABASE_POOL_MAX);
  const max = Number.isInteger(parsedMax) && parsedMax > 0 ? parsedMax : 10;

  const options: PoolConfig = {
    connectionString: url,
    max,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
    statement_timeout: 30_000,
    query_timeout: 30_000,
    application_name: 'society-erp',
  };

  if (env.DATABASE_SSL === 'require') {
    options.ssl = {
      rejectUnauthorized: env.DATABASE_SSL_REJECT_UNAUTHORIZED !== 'false',
    };
  }

  return options;
}

/**
 * Base Drizzle database type. Drizzle 0.45 requires the query-result HKT as a
 * first generic; `any` there keeps both the production `pg` driver and the
 * PGlite test driver assignable while query builders remain fully typed.
 */
export type Db = PgDatabase<any, typeof schema>;

let pool: Pool | undefined;
let instance: Db | undefined;

/** Test hook: inject a database (e.g. PGlite) behind the default `db` handle. */
export function setDb(database: Db | undefined): void {
  instance = database;
}

/** Clear an injected handle only if it is still the active one. */
export function clearDb(database: Db): void {
  if (instance === database) {
    instance = undefined;
  }
}

/** Production database connection from DATABASE_URL. */
export function getDb(): Db {
  if (instance) {
    return instance;
  }
  const shared = (globalThis as unknown as { __societyDevDb?: Db }).__societyDevDb;
  if (shared) {
    return shared;
  }
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error('DATABASE_URL is required to connect to the database');
  }
  if (!pool) {
    pool = new Pool(databasePoolOptions(url));
  }
  instance = drizzle(pool, { schema });
  return instance;
}

/**
 * Lazy default handle used by services. Resolving on first property access
 * keeps modules importable in tests that inject a PGlite database instead.
 */
export const db: Db = new Proxy({} as Db, {
  get(_target, property) {
    const resolved = getDb() as unknown as Record<PropertyKey, unknown>;
    const value = resolved[property];
    return typeof value === 'function' ? value.bind(resolved) : value;
  },
});
