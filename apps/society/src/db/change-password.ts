import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { getDb } from './client';
import { assertBootstrapPassword } from './seed-cli';
import { changeUserPassword } from './seed';

export type ChangePasswordArgs = { email: string; password: string };

/** Parse `--email ... --password ...`; NEW_PASSWORD avoids shell history. */
export function parseChangePasswordArgs(
  argv: string[],
  env: Record<string, string | undefined> = process.env,
): ChangePasswordArgs {
  const flags = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === '--email' || flag === '--password') {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith('--')) {
        throw new Error(`${flag} needs a value`);
      }
      flags.set(flag.slice(2), value);
      index += 1;
    }
  }
  const email = flags.get('email');
  const password = flags.get('password') ?? env.NEW_PASSWORD;
  if (!email || !password) {
    throw new Error('Usage: db:change-password --email <email> --password <new-password>');
  }
  return { email, password: assertBootstrapPassword(password, env, 'NEW_PASSWORD') };
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (invokedDirectly) {
  try {
    const { email, password } = parseChangePasswordArgs(process.argv.slice(2));
    await changeUserPassword(email, password, getDb());
    console.log(`Password updated for ${email}. Sign in at /login and verify access before go-live.`);
  } catch (error: unknown) {
    console.error(error);
    process.exitCode = 1;
  }
}
