import { describe, expect, it } from "vitest";
import { canAccess, requireActor, requireOwned, type Actor } from "@/modules/shared/application";
import { DomainError } from "@/modules/shared/domain";
import { ALICE, BOB, makeTask } from "../fixtures";

const alice: Actor = { kind: "user", userId: ALICE };
const bob: Actor = { kind: "user", userId: BOB };

describe("object-level authorization", () => {
  const alicesTask = { ...makeTask(), ownerId: ALICE };

  it("allows the owner", () => {
    expect(canAccess(alice, alicesTask)).toBe(true);
    expect(requireOwned(alice, alicesTask)).toBe(alicesTask);
  });

  it("denies another user (BOLA regression)", () => {
    expect(canAccess(bob, alicesTask)).toBe(false);
  });

  it("denies anonymous callers", () => {
    expect(canAccess(null, alicesTask)).toBe(false);
    expect(() => requireActor(null)).toThrow(expect.objectContaining({ code: "unauthenticated" }));
  });

  it("reports another user's record as not found, indistinguishable from a missing one", () => {
    const denied = captureError(() => requireOwned(bob, alicesTask));
    const missing = captureError(() => requireOwned(bob, null));
    expect(denied).toBeInstanceOf(DomainError);
    expect(denied?.code).toBe("not_found");
    expect(denied?.code).toBe(missing?.code);
    expect(denied?.message).toBe(missing?.message);
  });
});

function captureError(fn: () => unknown): DomainError | undefined {
  try {
    fn();
  } catch (error) {
    if (error instanceof DomainError) return error;
    throw error;
  }
  return undefined;
}
