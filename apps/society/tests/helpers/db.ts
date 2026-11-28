import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { clearDb, setDb, type Db } from '../../src/db/client';
import { applyFoundationMigration } from '../../src/db/migrate';
import * as schema from '../../src/db/schema';

/** Fresh in-memory Postgres (PGlite) migrated exactly like production. */
export async function createTestDb(): Promise<{
  db: Db;
  close: () => Promise<void>;
}> {
  const client = new PGlite();
  await client.waitReady;
  await applyFoundationMigration((sql) => client.exec(sql));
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
