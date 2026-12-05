import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const exchangeCodeForSession = vi.fn();
vi.mock("@/infrastructure/supabase/server", () => ({
  createServerSupabase: async () => ({ auth: { exchangeCodeForSession } }),
}));

const env: { SITE_URL?: string } = {};
vi.mock("@/infrastructure/config/server-env", () => ({ serverEnv: () => env }));

import { GET } from "@/app/auth/callback/route";

const call = (qs: string) => GET(new NextRequest(`http://localhost:3000/auth/callback${qs}`));
const location = (res: Response) => new URL(res.headers.get("location")!);

describe("GET /auth/callback", () => {
  afterEach(() => {
    delete env.SITE_URL;
  });

  it("redirects to sign-in when the code is missing", async () => {
    const res = await call("");
    expect(res.status).toBe(307);
    expect(location(res).pathname + location(res).search).toBe("/sign-in?error=link_expired");
  });

  it("redirects to sign-in when the exchange fails", async () => {
    exchangeCodeForSession.mockResolvedValue({ error: { code: "bad" } });
    const res = await call("?code=c");
    expect(res.status).toBe(307);
    expect(location(res).pathname).toBe("/sign-in");
    expect(location(res).search).toBe("?error=link_expired");
  });

  it("ignores an unsafe next on success", async () => {
    exchangeCodeForSession.mockResolvedValue({ error: null });
    const res = await call("?code=c&next=//evil.com");
    expect(res.status).toBe(307);
    expect(location(res).href).toBe("http://localhost:3000/");
  });

  it("redirects to SITE_URL when set, not the request origin", async () => {
    env.SITE_URL = "http://127.0.0.1:3100";
    exchangeCodeForSession.mockResolvedValue({ error: null });
    const res = await call("?code=c");
    expect(location(res).href).toBe("http://127.0.0.1:3100/");
  });

  it("ignores an unsafe next with SITE_URL set", async () => {
    env.SITE_URL = "http://127.0.0.1:3100";
    exchangeCodeForSession.mockResolvedValue({ error: null });
    const res = await call("?code=c&next=//evil.com");
    expect(location(res).href).toBe("http://127.0.0.1:3100/");
  });

  it("follows a safe next on success", async () => {
    exchangeCodeForSession.mockResolvedValue({ error: null });
    const res = await call("?code=c&next=/week");
    expect(location(res).pathname).toBe("/week");
  });
});
