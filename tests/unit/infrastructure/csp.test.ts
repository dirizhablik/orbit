import { describe, expect, it } from "vitest";
import { buildCsp } from "@/infrastructure/http/csp";

const directive = (csp: string, name: string) =>
  csp.split("; ").find((d) => d.startsWith(`${name} `)) ?? "";

describe("buildCsp", () => {
  const prod = buildCsp("abc123", { dev: false, supabaseUrl: "https://x.supabase.co" });

  it("puts the nonce in script-src with strict-dynamic", () => {
    expect(directive(prod, "script-src")).toBe("script-src 'self' 'nonce-abc123' 'strict-dynamic'");
  });
  it("has no unsafe-inline or unsafe-eval in production script-src", () => {
    expect(directive(prod, "script-src")).not.toContain("unsafe-");
  });
  it("allows unsafe-eval and ws: in dev", () => {
    const dev = buildCsp("n", { dev: true });
    expect(directive(dev, "script-src")).toContain("'unsafe-eval'");
    expect(directive(dev, "connect-src")).toContain("ws:");
    expect(dev).not.toContain("upgrade-insecure-requests");
  });
  it("allows the Supabase URL in connect-src", () => {
    expect(directive(prod, "connect-src")).toBe("connect-src 'self' https://x.supabase.co");
  });
  it("forbids framing", () => {
    expect(prod).toContain("frame-ancestors 'none'");
  });
});
