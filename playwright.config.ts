import { execFileSync } from "node:child_process";
import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT ?? 3100);
const baseURL = `http://127.0.0.1:${PORT}`;

/** The app's Supabase env, read from the running local stack (`pnpm db:start`). Never logged. */
function supabaseEnv(): Record<string, string> {
  const out = execFileSync("pnpm", ["-s", "supabase", "status", "-o", "env"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
  const status = Object.fromEntries(
    out.split("\n").flatMap((line) => {
      const m = /^([A-Z_0-9]+)="?(.*?)"?$/.exec(line.trim());
      return m?.[1] && m[2] !== undefined ? [[m[1], m[2]]] : [];
    }),
  );
  return {
    NEXT_PUBLIC_SUPABASE_URL: status.API_URL ?? "",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: status.PUBLISHABLE_KEY ?? status.ANON_KEY ?? "",
    SUPABASE_SECRET_KEY: status.SECRET_KEY ?? status.SERVICE_ROLE_KEY ?? "",
  };
}

/**
 * End-to-end tests build and serve the production app against local Supabase
 * (`pnpm db:start` first; Docker required). Sign-in emails are read from Mailpit.
 */
export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: true,
  // Local Supabase Auth times out sending sign-in emails when tests sign in concurrently.
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  // A test that only passes on retry fails the run, so retries never hide flakiness.
  failOnFlakyTests: Boolean(process.env.CI),
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : [["list"]],
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "desktop-chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile-chromium", use: { ...devices["Pixel 7"] } },
  ],
  webServer: {
    command: `pnpm build && pnpm start --hostname 127.0.0.1 --port ${PORT}`,
    url: `${baseURL}/api/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 240_000, // includes the build
    // SITE_URL must be on supabase/config.jsonc additional_redirect_urls.
    // Workers load this file too but never start the server.
    env: {
      ...(process.env.TEST_WORKER_INDEX ? {} : supabaseEnv()),
      APP_ENV: "test",
      SITE_URL: baseURL,
    },
  },
});
