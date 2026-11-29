import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { getDb, type Db } from './client';
import { branches, members, roles, society, users } from './schema';
import { seed } from './seed';

type Env = Record<string, string | undefined>;

/** The value seed() uses when no password is supplied. */
export const DEFAULT_SEED_PASSWORD = 'ChangeMe123!';

/**
 * Refuse the development default outside development/test. `source` is only
 * used in the error message, so the same policy can guard rotate/seed.
 */
export function assertBootstrapPassword(
  password: string | undefined,
  env: Env = process.env,
  source = 'SEED_USER_PASSWORD',
): string {
  const selected = password && password.length > 0 ? password : DEFAULT_SEED_PASSWORD;
  const isDev = env.NODE_ENV === 'development' || env.NODE_ENV === 'test';
  if (selected === DEFAULT_SEED_PASSWORD && !isDev) {
    throw new Error(
      `Refusing to use the default ${DEFAULT_SEED_PASSWORD} password outside development/test. Set ${source} to a strong password.`,
    );
  }
  return selected;
}

/** Seed is a first-run operation only: never merge into an existing database. */
export async function assertFreshDatabase(db: Db): Promise<void> {
  const [tenants, existingBranches, existingRoles, existingUsers, existingMembers] =
    await Promise.all([
      db.select({ id: society.id }).from(society).limit(1),
      db.select({ id: branches.id }).from(branches).limit(1),
      db.select({ id: roles.id }).from(roles).limit(1),
      db.select({ id: users.id }).from(users).limit(1),
      db.select({ id: members.id }).from(members).limit(1),
    ]);
  if (
    tenants.length > 0 ||
    existingBranches.length > 0 ||
    existingRoles.length > 0 ||
    existingUsers.length > 0 ||
    existingMembers.length > 0
  ) {
    throw new Error('Database is not empty; db:seed only runs on a freshly migrated database');
  }
}

/** Guarded production bootstrap: migrations are already applied by db:migrate. */
export async function seedForDeployment(db: Db = getDb(), env: Env = process.env): Promise<void> {
  const password = assertBootstrapPassword(env.SEED_USER_PASSWORD, env, 'SEED_USER_PASSWORD');
  await assertFreshDatabase(db);
  await seed(db, password);
}

export function printSeedNextSteps(): void {
  console.log(`Seed complete. Next steps:
1. Rotate the admin password: pnpm --filter @hasiru/society db:change-password -- --email demo@hasirushanti.in (set NEW_PASSWORD in the environment).
2. Sign in at /login and use the lock screen whenever you step away from the desk.
3. Configure and verify financial rules at /settings/rules before any money movement.`);
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (invokedDirectly) {
  await seedForDeployment()
    .then(() => printSeedNextSteps())
    .catch((error: unknown) => {
      console.error(error);
      process.exitCode = 1;
    });
}
