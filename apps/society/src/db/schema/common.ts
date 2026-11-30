import { customType } from 'drizzle-orm/pg-core';
import { decryptPii, encryptPii } from '../../lib/pii';

export { decryptPii, encryptPii };

/**
 * A text column encrypted on write. Reads deliberately return the raw
 * ciphertext: KYC plaintext may only be obtained through
 * `decryptPiiWithAudit`, which records the actor and branch first.
 */
export const encryptedText = customType<{ data: string; driverData: string }>({
  dataType() {
    return 'text';
  },
  toDriver(value) {
    return encryptPii(value);
  },
  fromDriver(value) {
    return value;
  },
});
