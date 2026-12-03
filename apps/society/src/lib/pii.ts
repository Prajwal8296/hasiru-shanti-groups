/**
 * KYC identifiers are encrypted at rest with AES-256-GCM. The key comes from
 * PII_ENCRYPTION_KEY; the development fallback keeps local/test databases
 * usable without external secret management.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

const ENVELOPE_PREFIX = 'enc:v1:';
const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;

function encryptionKey(): Buffer {
  const secret = process.env.PII_ENCRYPTION_KEY;
  if (!secret) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('PII_ENCRYPTION_KEY is required in production');
    }
    return createHash('sha256').update('society-erp-development-pii-key').digest();
  }
  return createHash('sha256').update(secret).digest();
}

/** Encrypt a plaintext value into a self-describing AES-256-GCM envelope. */
export function encryptPii(value: string): string {
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [
    ENVELOPE_PREFIX,
    iv.toString('base64url'),
    '.',
    tag.toString('base64url'),
    '.',
    ciphertext.toString('base64url'),
  ].join('');
}

/**
 * Mask an identifier for display, keeping only the last four characters.
 * Values of four characters or fewer are already non-identifying and are
 * returned unchanged.
 */
export function maskIdentifier(value: string): string {
  if (value.length <= 4) {
    return value;
  }
  return '•'.repeat(value.length - 4) + value.slice(-4);
}

/**
 * Decrypt an envelope written by encryptPii. Values without the envelope are
 * returned unchanged so pre-encryption/imported plaintext remains readable.
 * Tampered or truncated envelopes throw instead of silently leaking data.
 */
export function decryptPii(value: string): string {
  if (!value.startsWith(ENVELOPE_PREFIX)) {
    return value;
  }

  const parts = value.slice(ENVELOPE_PREFIX.length).split('.');
  if (parts.length !== 3) {
    throw new Error('Invalid encrypted PII value');
  }

  const [iv, tag, ciphertext] = parts;
  const decipher = createDecipheriv(ALGORITHM, encryptionKey(), Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertext, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}
