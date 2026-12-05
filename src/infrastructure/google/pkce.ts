import { createHash, randomBytes } from "node:crypto";

/** RFC 7636 S256: a 43-char base64url verifier and the base64url SHA-256 of it. */
export function createPkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

export function randomState(): string {
  return randomBytes(32).toString("base64url");
}
