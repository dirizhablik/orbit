import "server-only";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { DomainError } from "@/modules/shared/domain/errors";

export interface Sealed {
  ciphertext: Buffer;
  iv: Buffer;
  authTag: Buffer;
  keyVersion: number;
}

/** AES-256-GCM. `keyVersion` is stored with each seal so a rotated key can be told apart. */
export function createSecretBox(keyBase64: string, keyVersion = 1) {
  const key = Buffer.from(keyBase64, "base64");
  return {
    seal(plaintext: string): Sealed {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
      return { ciphertext, iv, authTag: cipher.getAuthTag(), keyVersion };
    },
    open(sealed: Sealed): string {
      try {
        if (sealed.keyVersion !== keyVersion) throw new Error("key version");
        const decipher = createDecipheriv("aes-256-gcm", key, sealed.iv, { authTagLength: 16 });
        decipher.setAuthTag(sealed.authTag);
        return Buffer.concat([decipher.update(sealed.ciphertext), decipher.final()]).toString(
          "utf8",
        );
      } catch {
        throw new DomainError("storage_failed", "Secret could not be opened");
      }
    },
  };
}
