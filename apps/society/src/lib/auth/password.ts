import { hash, verify } from '@node-rs/argon2';

/** OWASP-recommended Argon2id parameters (19 MiB, 2 passes, one lane). */
const HASH_OPTIONS = {
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

/** Argon2id hash of a password; the plaintext is never stored. */
export function hashPassword(password: string): Promise<string> {
  return hash(password, HASH_OPTIONS);
}

/** Constant-time comparison; malformed or unverifiable hashes are simply false. */
export async function verifyPassword(hashValue: string, password: string): Promise<boolean> {
  try {
    return await verify(hashValue, password, HASH_OPTIONS);
  } catch {
    return false;
  }
}
