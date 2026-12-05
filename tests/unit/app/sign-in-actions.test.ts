import { describe, expect, it, vi } from "vitest";

const signInWithOtp = vi.fn();
const env = vi.hoisted(() => ({ SITE_URL: undefined as string | undefined }));
vi.mock("@/infrastructure/supabase/server", () => ({
  createServerSupabase: async () => ({ auth: { signInWithOtp } }),
}));
vi.mock("@/infrastructure/config/server-env", () => ({ serverEnv: () => env }));
vi.mock("next/headers", () => ({
  headers: async () =>
    new Headers({ origin: "https://attacker.example", host: "attacker.example" }),
}));

import { sendMagicLink } from "@/app/sign-in/actions";

const form = (email: string) => {
  const f = new FormData();
  f.set("email", email);
  return f;
};

describe("sendMagicLink", () => {
  it("rejects an invalid email without calling Supabase", async () => {
    const res = await sendMagicLink(form("nope"));
    expect(res.ok).toBe(false);
    expect(signInWithOtp).not.toHaveBeenCalled();
  });

  it.each([{ status: 429 }, { code: "over_email_send_rate_limit" }])(
    "maps a rate limit %j to the friendly message",
    async (error) => {
      signInWithOtp.mockResolvedValue({ error });
      expect(await sendMagicLink(form("a@b.co"))).toEqual({
        ok: false,
        message: "Too many tries. Wait a minute and try again.",
      });
    },
  );

  it("never echoes the email in an error message", async () => {
    signInWithOtp.mockResolvedValue({ error: { status: 500, message: "failed for a@b.co" } });
    const res = await sendMagicLink(form("a@b.co"));
    expect(res.ok).toBe(false);
    expect(JSON.stringify(res)).not.toContain("a@b.co");
  });

  it("builds the redirect from SITE_URL, not request headers", async () => {
    env.SITE_URL = "https://orbit.example";
    signInWithOtp.mockResolvedValue({ error: null });
    expect(await sendMagicLink(form("a@b.co"))).toEqual({ ok: true });
    expect(signInWithOtp).toHaveBeenCalledWith({
      email: "a@b.co",
      options: { emailRedirectTo: "https://orbit.example/auth/callback" },
    });
  });
});
