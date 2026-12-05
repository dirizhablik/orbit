import { beforeAll, describe, expect, it } from "vitest";
import { SupabaseAccountDeleter } from "@/infrastructure/db/account-deleter";
import { UserIdSchema } from "@/modules/shared/domain";
import { adminClient, createTestUser } from "./helpers";

describe("account deletion", () => {
  beforeAll(() => {
    // Point the app's server env at local Supabase.
    process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.SUPABASE_URL;
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY;
  });

  it("after deletion the old session reads nothing", async () => {
    const a = await createTestUser("del");
    await adminClient().from("life_areas").insert({
      owner_id: a.id,
      name: "Health",
      kind: "fitness",
      color: "#112233",
      weight: 5,
      sort_order: 0,
    });
    expect((await a.client.from("profiles").select("id")).data).toHaveLength(1);
    expect((await a.client.from("life_areas").select("id")).data).toHaveLength(1);

    await new SupabaseAccountDeleter().deleteUser(UserIdSchema.parse(a.id));

    for (const table of ["profiles", "life_areas"] as const) {
      const { data } = await a.client.from(table).select("*");
      expect(data).toEqual([]);
    }
    expect((await a.client.auth.getUser()).error).not.toBeNull();
  });
});
