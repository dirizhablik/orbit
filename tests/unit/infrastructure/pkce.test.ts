import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createPkcePair, randomState } from "@/infrastructure/google/pkce";

const BASE64URL = /^[A-Za-z0-9_-]+$/;

describe("pkce", () => {
  it("challenge is base64url SHA-256 of the verifier", () => {
    const { verifier, challenge } = createPkcePair();
    expect(verifier).toMatch(BASE64URL);
    expect(verifier.length).toBeGreaterThanOrEqual(43);
    expect(verifier.length).toBeLessThanOrEqual(128);
    expect(challenge).toBe(createHash("sha256").update(verifier).digest("base64url"));
  });

  it("every pair and state is fresh", () => {
    expect(createPkcePair().verifier).not.toBe(createPkcePair().verifier);
    expect(randomState()).toMatch(BASE64URL);
    expect(randomState()).not.toBe(randomState());
  });
});
