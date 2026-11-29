import { PGlite } from '@electric-sql/pglite';
import { sql } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  query: vi.fn(async (_sql: string, _params?: unknown[]) => ({ rows: [] })),
  release: vi.fn(() => undefined),
  connect: vi.fn(async () => undefined as unknown),
  end: vi.fn(async () => undefined),
}));

vi.mock('pg', () => ({
  Pool: vi.fn().mockImplementation(() => mocks),
}));

import {
  applyFoundationMigration,
  applyMigrations,
  foundationMigrationSql,
  migrateWithPg,
  migrationFiles,
  migrationSql,
  type MigrationDriver,
} from '../../src/db/migrate';
import { createTestDb } from '../helpers/db';

mocks.connect.mockImplementation(async () => mocks);

function pgliteDriver(client: PGlite): MigrationDriver {
  return {
    exec: (text) => client.exec(text),
    query: async (text, params) => client.query(text, params),
  };
}

async function migrationState(client: PGlite) {
  const ledger = await client.query<{ name: string }>('SELECT name FROM _migrations ORDER BY name');
  const index = await client.query<{ indexname: string }>(`
    SELECT indexname FROM pg_indexes
    WHERE schemaname = 'public'
      AND tablename IN ('share_certificates', 'vouchers', 'ledger_accounts')
  `);
  const trigger = await client.query<{ tgname: string }>(`
    SELECT tgname FROM pg_trigger
    WHERE tgname IN (
      'share_transfers_append_only', 'audit_logs_append_only',
      'vouchers_append_only', 'ledger_entries_append_only'
    )
    ORDER BY tgname
  `);
  return {
    names: ledger.rows.map((row) => row.name),
    indexNames: index.rows.map((row) => row.indexname),
    triggers: trigger.rows.map((row) => row.tgname),
  };
}

describe('foundation migration runner', () => {
  it('applies the shared SQL file to a fresh database', async () => {
    const sqlText = foundationMigrationSql();
    expect(sqlText).toContain('CREATE TABLE ledger_entries');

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

  it('keeps ordered migrations in separate files without duplicating triggers', () => {
    expect(migrationFiles()).toEqual([
      '0000_foundation.sql',
      '0001_append_only.sql',
      '0002_audit_immutable.sql',
      '0003_ledger_constraints.sql',
      '0004_session_lock.sql',
    ]);
    expect(foundationMigrationSql()).not.toContain('reject_append_only_mutation');
    const next = migrationSql('0001_append_only.sql');
    expect(next).toContain('reject_append_only_mutation');
    expect(next).toContain('share_certificates_certificate_no_unique');
    const audit = migrationSql('0002_audit_immutable.sql');
    expect(audit).toContain('audit_logs_append_only BEFORE UPDATE OR DELETE');
    expect(audit).toContain('REVOKE UPDATE, DELETE');
    expect(audit).toContain('GRANT SELECT, INSERT');
    const ledger = migrationSql('0003_ledger_constraints.sql');
    expect(ledger).toContain('vouchers_voucher_no_unique');
    expect(ledger).toContain('ledger_accounts_branch_code_unique');
    expect(ledger).toContain('vouchers_reversal_of_unique');
    expect(ledger).toContain('vouchers_append_only BEFORE UPDATE OR DELETE');
    const lock = migrationSql('0004_session_lock.sql');
    expect(lock).toContain('ALTER TABLE sessions ADD COLUMN locked_at timestamptz');
    expect(lock).toContain('sessions_locked_user_idx');
  });

  it('applies every pending file in order on a fresh database and records the ledger', async () => {
    const client = new PGlite();
    try {
      expect(await applyMigrations(pgliteDriver(client))).toEqual([
        '0000_foundation.sql',
        '0001_append_only.sql',
        '0002_audit_immutable.sql',
        '0003_ledger_constraints.sql',
        '0004_session_lock.sql',
      ]);
      const state = await migrationState(client);
      expect(state.names).toEqual([
        '0000_foundation.sql',
        '0001_append_only.sql',
        '0002_audit_immutable.sql',
        '0003_ledger_constraints.sql',
        '0004_session_lock.sql',
      ]);
      expect(state.indexNames).toContain('share_certificates_certificate_no_unique');
      expect(state.indexNames).toContain('vouchers_voucher_no_unique');
      expect(state.indexNames).toContain('vouchers_reversal_of_unique');
      expect(state.indexNames).toContain('ledger_accounts_branch_code_unique');
      expect(state.triggers).toEqual([
        'audit_logs_append_only',
        'ledger_entries_append_only',
        'share_transfers_append_only',
        'vouchers_append_only',
      ]);
      const table = await client.query(`
        SELECT table_name FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = 'ledger_entries'
      `);
      expect(table.rows).toHaveLength(1);
    } finally {
      await client.close();
    }
  });

  it('is idempotent: a second run applies nothing and leaves one ledger row per file', async () => {
    const client = new PGlite();
    try {
      const driver = pgliteDriver(client);
      await applyMigrations(driver);
      expect(await applyMigrations(driver)).toEqual([]);
      expect((await migrationState(client)).names).toEqual([
        '0000_foundation.sql',
        '0001_append_only.sql',
        '0002_audit_immutable.sql',
        '0003_ledger_constraints.sql',
        '0004_session_lock.sql',
      ]);
    } finally {
      await client.close();
    }
  });

  it('records an already-applied foundation without re-running it, then applies pending files', async () => {
    const client = new PGlite();
    try {
      await applyFoundationMigration((text) => client.exec(text));
      expect(await applyMigrations(pgliteDriver(client))).toEqual([
        '0001_append_only.sql',
        '0002_audit_immutable.sql',
        '0003_ledger_constraints.sql',
        '0004_session_lock.sql',
      ]);
      const state = await migrationState(client);
      expect(state.names).toEqual([
        '0000_foundation.sql',
        '0001_append_only.sql',
        '0002_audit_immutable.sql',
        '0003_ledger_constraints.sql',
        '0004_session_lock.sql',
      ]);
      expect(state.triggers).toEqual([
        'audit_logs_append_only',
        'ledger_entries_append_only',
        'share_transfers_append_only',
        'vouchers_append_only',
      ]);
      expect(state.indexNames).toContain('share_certificates_certificate_no_unique');
    } finally {
      await client.close();
    }
  });

  it('catches up a database that already had the old trigger DDL but no ledger', async () => {
    const client = new PGlite();
    try {
      await applyFoundationMigration((text) => client.exec(text));
      // Simulate the pre-ledger database: the trigger function and one trigger
      // exist, but 0001 has never been recorded or fully applied.
      await client.exec(`
        CREATE FUNCTION reject_append_only_mutation() RETURNS trigger AS $$
        BEGIN
          RAISE EXCEPTION 'append-only table % does not allow %', TG_TABLE_NAME, TG_OP;
        END;
        $$ LANGUAGE plpgsql;
        CREATE TRIGGER share_transfers_append_only BEFORE UPDATE OR DELETE
          ON share_transfers FOR EACH STATEMENT
          EXECUTE FUNCTION reject_append_only_mutation();
      `);
      expect(await applyMigrations(pgliteDriver(client))).toEqual([
        '0001_append_only.sql',
        '0002_audit_immutable.sql',
        '0003_ledger_constraints.sql',
        '0004_session_lock.sql',
      ]);
      const state = await migrationState(client);
      expect(state.names).toEqual([
        '0000_foundation.sql',
        '0001_append_only.sql',
        '0002_audit_immutable.sql',
        '0003_ledger_constraints.sql',
        '0004_session_lock.sql',
      ]);
      expect(state.triggers).toEqual([
        'audit_logs_append_only',
        'ledger_entries_append_only',
        'share_transfers_append_only',
        'vouchers_append_only',
      ]);
      expect(state.indexNames).toContain('share_certificates_certificate_no_unique');
    } finally {
      await client.close();
    }
  });

  it('routes every ordered file through the production pg driver', async () => {
    const originalUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = 'postgres://user:pass@localhost:5432/society';
    mocks.query.mockClear();
    mocks.end.mockClear();
    mocks.release.mockClear();
    try {
      await migrateWithPg();
      const statements = mocks.query.mock.calls.map((call) => call[0]);
      const foundationIndex = statements.indexOf(foundationMigrationSql());
      const nextIndex = statements.indexOf(migrationSql('0001_append_only.sql'));
      const auditIndex = statements.indexOf(migrationSql('0002_audit_immutable.sql'));
      const ledgerIndex = statements.indexOf(migrationSql('0003_ledger_constraints.sql'));
      const lockIndex = statements.indexOf(migrationSql('0004_session_lock.sql'));
      expect(foundationIndex).toBeGreaterThanOrEqual(0);
      expect(nextIndex).toBeGreaterThan(foundationIndex);
      expect(auditIndex).toBeGreaterThan(nextIndex);
      expect(ledgerIndex).toBeGreaterThan(auditIndex);
      expect(lockIndex).toBeGreaterThan(ledgerIndex);
      expect(statements.some((text) => text.includes('CREATE TABLE IF NOT EXISTS _migrations'))).toBe(
        true,
      );
      expect(statements.filter((text) => text.includes('INSERT INTO _migrations'))).toHaveLength(5);
      expect(mocks.connect).toHaveBeenCalledTimes(1);
      expect(mocks.release).toHaveBeenCalledTimes(1);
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

describe('ordered migration DDL', () => {
  it('adds the nullable session lock column and its partial index', async () => {
    const { db, close } = await createTestDb();
    try {
      const columns = await db.execute(sql`
        SELECT column_name, is_nullable FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'sessions'
          AND column_name IN ('locked_at', 'locked_by')
        ORDER BY column_name
      `);
      expect(columns.rows).toEqual([
        { column_name: 'locked_at', is_nullable: 'YES' },
        { column_name: 'locked_by', is_nullable: 'YES' },
      ]);
      const indexes = await db.execute(sql`
        SELECT indexname FROM pg_indexes
        WHERE schemaname = 'public' AND tablename = 'sessions'
          AND indexname = 'sessions_locked_user_idx'
      `);
      expect(indexes.rows).toHaveLength(1);
    } finally {
      await close();
    }
  });

  it('exposes the ledger through the injected test database', async () => {
    const { db, close } = await createTestDb();
    try {
      const rows = await db.execute(sql`SELECT name FROM _migrations ORDER BY name`);
      expect(rows.rows.map((row: { name: string }) => row.name)).toEqual([
        '0000_foundation.sql',
        '0001_append_only.sql',
        '0002_audit_immutable.sql',
        '0003_ledger_constraints.sql',
        '0004_session_lock.sql',
      ]);
    } finally {
      await close();
    }
  });
});
