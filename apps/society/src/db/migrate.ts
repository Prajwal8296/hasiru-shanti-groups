import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Pool } from 'pg';

const migrationFile = fileURLToPath(new URL('./migrations/0000_foundation.sql', import.meta.url));

/** The one foundation migration, read verbatim from disk. */
export function foundationMigrationSql(): string {
  return readFileSync(migrationFile, 'utf8');
}

/**
 * Apply the foundation migration through any driver. Production passes a
 * `pg` Pool query function; tests pass PGlite's `exec`, so both execute the
 * exact same SQL with no drizzle-kit journal involved.
 */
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
  const pool = new Pool({ connectionString: url });
  try {
    await applyFoundationMigration((sql) => pool.query(sql));
  } finally {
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
