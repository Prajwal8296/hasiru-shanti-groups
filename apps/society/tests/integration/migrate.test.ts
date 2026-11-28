import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  query: vi.fn(async (_sql: string) => ({ rows: [] })),
  end: vi.fn(async () => undefined),
}));

vi.mock('pg', () => ({
  Pool: vi.fn().mockImplementation(() => mocks),
}));

import {
  applyFoundationMigration,
  foundationMigrationSql,
  migrateWithPg,
} from '../../src/db/migrate';

describe('foundation migration runner', () => {
  it('applies the shared SQL file to a fresh database', async () => {
    const sql = foundationMigrationSql();
    expect(sql).toContain('CREATE TABLE ledger_entries');

    const client = new PGlite();
    try {
      await applyFoundationMigration((text) => client.exec(text));
      const result = await client.query(`
        SELECT table_name FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = 'ledger_entries'
      `);
      expect(result.rows).toHaveLength(1);
    } finally {
      await client.close();
    }
  });

  it('executes that exact SQL through the production pg driver', async () => {
    const originalUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = 'postgres://user:pass@localhost:5432/society';
    mocks.query.mockClear();
    mocks.end.mockClear();
    try {
      await migrateWithPg();
      expect(mocks.query).toHaveBeenCalledTimes(1);
      expect(mocks.query.mock.calls[0][0]).toBe(foundationMigrationSql());
      expect(mocks.end).toHaveBeenCalledTimes(1);
    } finally {
      if (originalUrl === undefined) {
        delete process.env.DATABASE_URL;
      } else {
        process.env.DATABASE_URL = originalUrl;
      }
    }
  });
});
