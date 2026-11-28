import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { clearDb, setDb, type Db } from '../../src/db/client';
import * as schema from '../../src/db/schema';

const migration = resolve(
  import.meta.dirname,
  '../../src/db/migrations/0000_foundation.sql',
);

/** Fresh in-memory Postgres (PGlite) with the production foundation migration applied. */
export async function createTestDb(): Promise<{
  db: Db;
  close: () => Promise<void>;
}> {
  const client = new PGlite();
  await client.waitReady;
  await client.exec(readFileSync(migration, 'utf8'));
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
