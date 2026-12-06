import { beforeEach, describe, expect, it, vi } from "vitest";
import { DomainError } from "@/modules/shared/domain";

vi.mock("server-only", () => ({}));
vi.mock("@/infrastructure/supabase/server", () => ({ createServerSupabase: async () => ({}) }));
vi.mock("@/infrastructure/auth/get-actor", () => ({ getActor: async () => null }));

const redirect = vi.fn((path: string) => {
  throw new Error(`redirect:${path}`);
});
vi.mock("next/navigation", () => ({ redirect: (path: string) => redirect(path) }));

const getProfile = vi.fn();
vi.mock("@/modules/profile/application/use-cases", () => ({
  getProfile: (...args: unknown[]) => getProfile(...args),
}));

import { loadProfileOrSignIn } from "@/app/(app)/data";

beforeEach(() => {
  redirect.mockClear();
  getProfile.mockReset();
});

describe("loadProfileOrSignIn", () => {
  it("returns the profile when signed in", async () => {
    getProfile.mockResolvedValue({ id: "p" });
    await expect(loadProfileOrSignIn()).resolves.toEqual({ id: "p" });
    expect(redirect).not.toHaveBeenCalled();
  });

  it.each(["unauthenticated", "not_found"] as const)(
    "redirects to sign-in on %s instead of erroring",
    async (code) => {
      getProfile.mockRejectedValue(new DomainError(code, "x"));
      await expect(loadProfileOrSignIn()).rejects.toThrow("redirect:/sign-in");
    },
  );

  it("rethrows other failures", async () => {
    getProfile.mockRejectedValue(new DomainError("storage_failed", "x"));
    await expect(loadProfileOrSignIn()).rejects.toThrow("x");
    expect(redirect).not.toHaveBeenCalled();
  });
});
