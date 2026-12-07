import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createSecretBox } from "@/infrastructure/crypto/secret-box";

const key = () => randomBytes(32).toString("base64");

describe("secret box", () => {
  it("seal then open returns the plaintext", () => {
    const box = createSecretBox(key());
    expect(box.open(box.seal("refresh-token"))).toBe("refresh-token");
  });

  it("two seals of the same text differ", () => {
    const box = createSecretBox(key());
    // 32 bytes: a 1-byte ciphertext from two random IVs collides once in 256 runs.
    const text = "x".repeat(32);
    const [a, b] = [box.seal(text), box.seal(text)];
    expect(a.iv.equals(b.iv)).toBe(false);
    expect(a.ciphertext.equals(b.ciphertext)).toBe(false);
  });

  it("a flipped ciphertext byte fails to open", () => {
    const box = createSecretBox(key());
    const sealed = box.seal("secret");
    sealed.ciphertext[0] = (sealed.ciphertext[0] ?? 0) ^ 1;
    expect(() => box.open(sealed)).toThrow("Secret could not be opened");
  });

  it("a different key fails to open", () => {
    const sealed = createSecretBox(key()).seal("secret");
    expect(() => createSecretBox(key()).open(sealed)).toThrow("Secret could not be opened");
  });

  it("a different keyVersion fails to open", () => {
    const k = key();
    const sealed = createSecretBox(k, 1).seal("secret");
    expect(() => createSecretBox(k, 2).open(sealed)).toThrow("Secret could not be opened");
  });

  it("a truncated auth tag fails to open", () => {
    const box = createSecretBox(key());
    const sealed = box.seal("secret");
    sealed.authTag = sealed.authTag.subarray(0, 4);
    expect(() => box.open(sealed)).toThrow("Secret could not be opened");
  });
});
