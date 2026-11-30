import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { setDb, type Db } from './client';
import { applyMigrations } from './migrate';
import * as schema from './schema';
import { seed } from './seed';

let instance: Db | undefined;

/**
 * Local-preview only. Creates ONE embedded Postgres for the lifetime of the
 * Node process, applies the same ordered migrations as production and seeds a
 * demo admin. Production must set DATABASE_URL and use the real `pg` driver.
 */
export async function initDevDatabase(): Promise<Db> {
  if (instance) {
    return instance;
  }

  const client = new PGlite();
  await client.waitReady;
  await applyMigrations({
    exec: (sql) => client.exec(sql),
    query: async (sql, params) => client.query(sql, params),
  });

  const db: Db = drizzle(client, { schema });
  await seed(db, process.env.SEED_USER_PASSWORD ?? 'ChangeMe123!');
  setDb(db);
  // Next dev can bundle instrumentation and route handlers separately; the
  // global makes the same instance visible to every server module graph.
  (globalThis as unknown as { __societyDevDb?: Db }).__societyDevDb = db;
  instance = db;
  return db;
}
