import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Pool } from 'pg';
import { databasePoolOptions } from './client';

/** Works both from the app directory (dev/CLI) and the monorepo root (tests). */
function migrationsDirectory(): string {
  const candidates = [
    resolve(process.cwd(), 'src/db/migrations'),
    resolve(process.cwd(), 'apps/society/src/db/migrations'),
  ];
  const found = candidates.find((candidate) => existsSync(candidate));
  if (!found) {
    throw new Error(`Migrations directory not found in: ${candidates.join(', ')}`);
  }
  return found;
}
const foundationFileName = '0000_foundation.sql';
const migrationFileName = /^\d{4}_[a-z0-9_-]+\.sql$/i;

/** The original foundation SQL, read verbatim from disk. */
export function foundationMigrationSql(): string {
  return readFileSync(resolve(migrationsDirectory(), foundationFileName), 'utf8');
}

/** Ordered migration filenames (0000, 0001, ...), never filesystem order. */
export function migrationFiles(): string[] {
  return readdirSync(migrationsDirectory())
    .filter((name) => migrationFileName.test(name))
    .sort();
}

export function migrationSql(fileName: string): string {
  return readFileSync(resolve(migrationsDirectory(), fileName), 'utf8');
}

/**
 * Both PGlite (tests) and `pg` (production) provide these two primitives.
 * Whole SQL files go through `exec`; the migration ledger uses `query` so its
 * parameters are bound rather than interpolated.
 */
export interface MigrationDriver {
  exec: (sql: string) => Promise<unknown>;
  query: <T>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }>;
}

const ledgerDdl = `
  CREATE TABLE IF NOT EXISTS _migrations (
    name text PRIMARY KEY,
    applied_at timestamptz NOT NULL DEFAULT now()
  )
`;

/**
 * Apply every pending migration in filename order, recording each one in
 * `_migrations` in the same transaction as the DDL. A database that already
 * has the foundation tables but no ledger (migrated before the ledger existed)
 * is treated as having applied 0000, so only newer files run there.
 */
export async function applyMigrations(driver: MigrationDriver): Promise<string[]> {
  await driver.exec(ledgerDdl);

  const [ledger, foundation] = await Promise.all([
    driver.query<{ name: string }>('SELECT name FROM _migrations'),
    driver.query<{ present: boolean }>(`
      SELECT EXISTS (
        SELECT 1 FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = 'society'
      ) AS present
    `),
  ]);
  const applied = new Set(ledger.rows.map((row) => row.name));
  if (foundation.rows[0]?.present && !applied.has(foundationFileName)) {
    await driver.query('INSERT INTO _migrations (name) VALUES ($1) ON CONFLICT DO NOTHING', [
      foundationFileName,
    ]);
    applied.add(foundationFileName);
  }

  const pending = migrationFiles().filter((name) => !applied.has(name));
  for (const name of pending) {
    await driver.exec('BEGIN');
    try {
      await driver.exec(migrationSql(name));
      await driver.query('INSERT INTO _migrations (name) VALUES ($1)', [name]);
      await driver.exec('COMMIT');
    } catch (error) {
      await driver.exec('ROLLBACK');
      throw error;
    }
  }
  return pending;
}

/** Kept for callers that intentionally apply only the original foundation SQL. */
export async function applyFoundationMigration(
  execute: (sql: string) => Promise<unknown>,
): Promise<void> {
  await execute(foundationMigrationSql());
}

/** CLI entry point for `pnpm db:migrate`. */
export async function migrateWithPg(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error('DATABASE_URL is required to run migrations');
  }
  const pool = new Pool(databasePoolOptions(url));
  // One checked-out client for the whole run: BEGIN/COMMIT must share the
  // connection with the migration DDL and the ledger insert.
  const client = await pool.connect();
  try {
    const driver: MigrationDriver = {
      exec: (sql) => client.query(sql),
      query: (async (sql, params) => client.query(sql, params)) as MigrationDriver['query'],
    };
    await applyMigrations(driver);
  } finally {
    client.release();
    await pool.end();
  }
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (invokedDirectly) {
  await migrateWithPg().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
