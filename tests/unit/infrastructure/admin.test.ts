import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const env: Record<string, string | undefined> = {};
vi.mock("@/infrastructure/config/server-env", () => ({ serverEnv: () => env }));

import { createAdminSupabase } from "@/infrastructure/supabase/admin";

describe("createAdminSupabase", () => {
  it("without the service key throws integrations_not_configured, not a validation error", () => {
    env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:54321";
    expect(() => createAdminSupabase()).toThrow(
      expect.objectContaining({ name: "IntegrationError", code: "integrations_not_configured" }),
    );
  });
});
