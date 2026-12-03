import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { branches, users } from '../../src/db';
import { parseChangePasswordArgs } from '../../src/db/change-password';
import { changeUserPassword, passwordMatches } from '../../src/db/seed';
import {
  assertBootstrapPassword,
  assertFreshDatabase,
  seedForDeployment,
} from '../../src/db/seed-cli';
import {
  assertRulesVerified,
  RulesNotVerifiedError,
  saveRules,
  verifyRules,
} from '../../src/lib/rules/gate';
import { createTestDb } from '../helpers/db';

const INITIAL_PASSWORD = 'StrongInitial123!';
const ROTATED_PASSWORD = 'RotatedAfterSeed123!';
const DEV_ENV: Record<string, string | undefined> = {
  NODE_ENV: 'development',
  SEED_USER_PASSWORD: INITIAL_PASSWORD,
};

describe('production bootstrap guards', () => {
  it('refuses the development default password outside development/test', () => {
    expect(() => assertBootstrapPassword(undefined, { NODE_ENV: 'production' })).toThrow(
      /default ChangeMe123! password/i,
    );
    expect(() =>
      assertBootstrapPassword('ChangeMe123!', { NODE_ENV: 'production' }),
    ).toThrow(/default ChangeMe123! password/i);
    expect(() => assertBootstrapPassword('', { NODE_ENV: 'production' })).toThrow(
      /default ChangeMe123! password/i,
    );
    expect(assertBootstrapPassword(INITIAL_PASSWORD, { NODE_ENV: 'production' })).toBe(
      INITIAL_PASSWORD,
    );
    expect(assertBootstrapPassword(undefined, { NODE_ENV: 'test' })).toBe('ChangeMe123!');
  });

  it('requires an explicit password for the rotate CLI and applies the same rule', () => {
    expect(() => parseChangePasswordArgs([], { NODE_ENV: 'development' })).toThrow(/usage/i);
    expect(
      parseChangePasswordArgs(['--email', 'demo@hasirushanti.in'], {
        NODE_ENV: 'production',
        NEW_PASSWORD: ROTATED_PASSWORD,
      }),
    ).toEqual({ email: 'demo@hasirushanti.in', password: ROTATED_PASSWORD });
    expect(() =>
      parseChangePasswordArgs(['--email', 'demo@hasirushanti.in'], {
        NODE_ENV: 'production',
        NEW_PASSWORD: 'ChangeMe123!',
      }),
    ).toThrow(/default ChangeMe123! password/i);
  });
});

describe('migrate → seed → change password → configure rules', () => {
  it('bootstraps a fresh PGlite database and refuses to seed it twice', async () => {
    const { db: testDb, close } = await createTestDb();
    try {
      // 1. Migrations are applied by createTestDb; there are no users yet.
      await assertFreshDatabase(testDb);
      expect(await testDb.select().from(users)).toEqual([]);

      // 2. Seed with a strong password, even in development.
      await seedForDeployment(testDb, DEV_ENV);
      const [admin] = await testDb.select().from(users).where(eq(users.email, 'demo@hasirushanti.in'));
      expect(admin).toBeDefined();
      expect(await passwordMatches(admin!.passwordHash, INITIAL_PASSWORD)).toBe(true);
      await expect(assertFreshDatabase(testDb)).rejects.toThrow(/not empty/i);

      // 3. Rotate the password before go-live.
      await changeUserPassword('demo@hasirushanti.in', ROTATED_PASSWORD, testDb);
      const [rotated] = await testDb
        .select()
        .from(users)
        .where(eq(users.email, 'demo@hasirushanti.in'));
      expect(await passwordMatches(rotated!.passwordHash, INITIAL_PASSWORD)).toBe(false);
      expect(await passwordMatches(rotated!.passwordHash, ROTATED_PASSWORD)).toBe(true);

      // 4. Configure rules; the go-live gate opens only after verification.
      const [branch] = await testDb.select().from(branches).where(eq(branches.code, 'KA'));
      await saveRules({ branchId: branch!.id, savingsRateBps: 600 }, admin!.id);
      await expect(assertRulesVerified(branch!.id)).rejects.toBeInstanceOf(RulesNotVerifiedError);
      await verifyRules(admin!.id, branch!.id);
      await expect(assertRulesVerified(branch!.id)).resolves.toBeUndefined();
    } finally {
      await close();
    }
  });
});
