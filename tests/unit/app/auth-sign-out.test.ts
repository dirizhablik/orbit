import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const signOut = vi.fn().mockResolvedValue({});
vi.mock("@/infrastructure/supabase/server", () => ({
  createServerSupabase: async () => ({ auth: { signOut } }),
}));

const env: { SITE_URL?: string } = {};
vi.mock("@/infrastructure/config/server-env", () => ({ serverEnv: () => env }));

import { POST } from "@/app/auth/sign-out/route";

describe("POST /auth/sign-out", () => {
  afterEach(() => {
    delete env.SITE_URL;
  });

  it("signs out and redirects to SITE_URL/sign-in", async () => {
    env.SITE_URL = "http://127.0.0.1:3100";
    const res = await POST(
      new NextRequest("http://localhost:3000/auth/sign-out", { method: "POST" }),
    );
    expect(signOut).toHaveBeenCalledWith({ scope: "local" });
    expect([303, 307]).toContain(res.status);
    expect(res.headers.get("location")).toBe("http://127.0.0.1:3100/sign-in");
  });
});
