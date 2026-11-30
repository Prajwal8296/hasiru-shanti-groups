import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { clearDb, setDb, type Db } from '../../src/db/client';
import { applyMigrations } from '../../src/db/migrate';
import * as schema from '../../src/db/schema';

/** Fresh in-memory Postgres (PGlite) migrated exactly like production. */
export async function createTestDb(): Promise<{
  db: Db;
  close: () => Promise<void>;
}> {
  const client = new PGlite();
  await client.waitReady;
  await applyMigrations({
    exec: (sql) => client.exec(sql),
    query: async (sql, params) => client.query(sql, params),
  });
  const db: Db = drizzle(client, { schema });
  setDb(db);
  return {
    db,
    close: async () => {
      clearDb(db);
      await client.close();
    },
  };
}
