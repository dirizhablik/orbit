import { describe, expect, it } from "vitest";
import { errorDigest } from "@/lib/error-digest";

describe("errorDigest", () => {
  it("returns the digest Next.js attaches to server errors", () => {
    expect(errorDigest(Object.assign(new Error("boom"), { digest: "123" }))).toBe("123");
  });

  it("returns null for anything without a string digest", () => {
    for (const value of [new Error("x"), { digest: 42 }, null, "digest", undefined]) {
      expect(errorDigest(value)).toBeNull();
    }
  });
});
