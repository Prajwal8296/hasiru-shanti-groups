import { customType } from 'drizzle-orm/pg-core';
import { decryptPii, encryptPii } from '../../lib/pii';

export { decryptPii, encryptPii };

/** A text column whose values are encrypted on write and decrypted on read. */
export const encryptedText = customType<{ data: string; driverData: string }>({
  dataType() {
    return 'text';
  },
  toDriver(value) {
    return encryptPii(value);
  },
  fromDriver(value) {
    return decryptPii(value);
  },
});
