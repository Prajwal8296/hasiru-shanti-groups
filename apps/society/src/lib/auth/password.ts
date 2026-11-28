import { hash, verify } from '@node-rs/argon2';

/** OWASP-recommended Argon2id parameters (19 MiB, 2 passes, one lane). */
const HASH_OPTIONS = {
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

/**
 * Fixed Argon2id hash of a password no user can have. Unknown or inactive
 * emails are verified against this hash so every failed sign-in pays the same
 * Argon2 cost and does not leak whether an email exists.
 */
export const DUMMY_PASSWORD_HASH =
  '$argon2id$v=19$m=19456,t=2,p=1$s+vtD/BlKQOG87mlXnsaQQ$pWAhQz5Ltvg40tWAhDRxMAqiuPPU4A3uKXG0IgZlWlM';

/** Argon2id hash of a password; the plaintext is never stored. */
export function hashPassword(password: string): Promise<string> {
  return hash(password, HASH_OPTIONS);
}

/** Compare using only the parameters encoded in the stored hash. */
export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  try {
    return await verify(hash, password);
  } catch {
    return false;
  }
}
