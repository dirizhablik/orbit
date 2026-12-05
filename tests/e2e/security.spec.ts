import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./helpers/sign-in";

test.describe("HTTP security baseline", () => {
  test("pages send hardening headers", async ({ request }) => {
    const response = await request.get("/");
    const headers = response.headers();
    expect(headers["x-powered-by"]).toBeUndefined();
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(headers["permissions-policy"]).toContain("camera=()");

    const csp = headers["content-security-policy"] ?? "";
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).not.toContain("unsafe-eval");
  });

  test("health check is uncached and discloses no configuration", async ({ request }) => {
    const response = await request.get("/api/health");
    expect(response.status()).toBe(200);
    expect(response.headers()["cache-control"]).toContain("no-store");
    const body: unknown = await response.json();
    expect(body).toEqual({ status: "ok", environment: "test", version: expect.any(String) });
  });

  test("export requires a session", async ({ request }) => {
    const response = await request.get("/api/export", { headers: { cookie: "" } });
    expect(response.status()).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthenticated" });
    expect(response.headers()["cache-control"]).toContain("no-store");
  });

  test("CSP has a nonce and no unsafe-inline for scripts", async ({ request }) => {
    const csp = (await request.get("/sign-in")).headers()["content-security-policy"] ?? "";
    const scriptSrc = /script-src([^;]*)/.exec(csp)?.[1] ?? "";
    expect(scriptSrc).toMatch(/'nonce-[^']+'/);
    expect(scriptSrc).not.toContain("'unsafe-inline'");
  });

  async function expectEveryScriptNonced(page: Page, path: string) {
    const response = await page.goto(path);
    const csp = (await response?.headerValue("content-security-policy")) ?? "";
    const nonce = /'nonce-([^']+)'/.exec(csp)?.[1];
    expect(nonce).toBeTruthy();
    // Read the raw document: browsers hide the nonce attribute from the DOM.
    const html = (await response?.text()) ?? "";
    const tags = html.match(/<script\b[^>]*>/gi) ?? [];
    expect(tags.length).toBeGreaterThan(0);
    for (const tag of tags) expect(tag).toContain(`nonce="${nonce}"`);
  }

  test("every script on /sign-in carries the nonce", async ({ page }) => {
    await expectEveryScriptNonced(page, "/sign-in");
  });

  test("every script on a 404 page carries the nonce", async ({ page }) => {
    await expectEveryScriptNonced(page, "/does-not-exist");
  });

  test("every script on / (signed in) carries the nonce", async ({ page }) => {
    await signIn(page);
    await expectEveryScriptNonced(page, "/");
  });

  test("the client bundle holds no secret key", () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else files.push(full);
      }
    };
    walk(".next/static");
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      // supabase-js itself checks the bare "sb_secret_" prefix, so only a key-shaped value counts.
      // Booleans, so a failure names the file without dumping the bundle.
      expect([file, text.includes("SUPABASE_SECRET_KEY")]).toEqual([file, false]);
      expect([file, /sb_secret_\w{8,}/.test(text)]).toEqual([file, false]);
    }
  });
});
