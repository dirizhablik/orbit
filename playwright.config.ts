import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT ?? 3100);
const baseURL = `http://127.0.0.1:${PORT}`;
/** Serves the Canvas feed fixture; the app sends `canvas.test` here only when APP_ENV is test. */
const CANVAS_FIXTURE_ORIGIN = "http://127.0.0.1:4010";
/** The fake AI (tests/e2e/fixtures/fake-ai-server.mjs), so the E2E never calls a real provider. */
const FAKE_AI_ORIGIN = "http://127.0.0.1:4011";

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
  // Capped: local Supabase Auth gets slow when many tests sign in at once.
  workers: 2,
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
  webServer: [
    {
      command: "node tests/e2e/fixtures/canvas-feed-server.mjs",
      url: `${CANVAS_FIXTURE_ORIGIN}/feeds/calendars/user_e2e.ics`,
      reuseExistingServer: !process.env.CI,
    },
    {
      command: "node tests/e2e/fixtures/fake-ai-server.mjs",
      url: `${FAKE_AI_ORIGIN}/health`,
      reuseExistingServer: !process.env.CI,
    },
    {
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
        CANVAS_FIXTURE_ORIGIN,
        // A throwaway key per run, so the E2E never depends on (or reads) .env.local's secrets.
        TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
        // Set here, so they win over any AI_* in .env.local (Next never overrides process env).
        AI_BASE_URL: `${FAKE_AI_ORIGIN}/v1`,
        AI_API_KEY: "e2e",
        AI_MODEL: "fake",
        AI_PROVIDER_NAME: "Fake AI",
        AI_NO_TRAINING: "false",
      },
    },
  ],
});
