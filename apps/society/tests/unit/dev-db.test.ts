import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { getDb } from '../../src/db/client';
import { initDevDatabase } from '../../src/db/dev';
import { users } from '../../src/db/schema';

describe('embedded development database', () => {
  afterAll(async () => {
    // The PGlite instance lives for the process; the test file owns its own
    // Vitest environment, so no global cleanup is needed here.
  });

  it('migrates and seeds an in-memory database for local preview', async () => {
    const db = await initDevDatabase();

    expect(getDb()).toBe(db);

    const admin = await db.select().from(users).where(eq(users.email, 'demo@hasirushanti.in'));
    expect(admin).toHaveLength(1);
    expect(admin[0]?.isActive).toBe(true);

    const ledger = await db.execute<{ name: string }>('SELECT name FROM _migrations ORDER BY name');
    expect(ledger.rows.map((row: { name: string }) => row.name)).toEqual([
      '0000_foundation.sql',
      '0001_append_only.sql',
      '0002_audit_immutable.sql',
      '0003_ledger_constraints.sql',
      '0004_session_lock.sql',
      '0005_savings.sql',
      '0006_login_attempts.sql',
      '0007_kyc_view.sql',
      '0008_rule_config_branch_idx.sql',
      '0009_savings_hardening.sql',
      '0010_share_capital.sql',
    ]);
  });

  it('is idempotent across repeated initialization', async () => {
    const first = await initDevDatabase();
    const second = await initDevDatabase();

    expect(second).toBe(first);
  });
});
