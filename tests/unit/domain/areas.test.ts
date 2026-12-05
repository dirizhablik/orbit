import { describe, expect, it } from "vitest";
import { resolveAreaId, suggestDefaultAreaId } from "@/modules/integrations/domain";
import { LifeAreaIdSchema } from "@/modules/shared/domain";
import { instant, makeArea } from "../fixtures";

const id = (n: number) => LifeAreaIdSchema.parse(`00000000-0000-4000-8000-00000000000${n}`);
const school = makeArea({ id: id(1), kind: "academics", sortOrder: 2 });
const lab = makeArea({ id: id(2), kind: "academics", name: "Lab", sortOrder: 1 });
const gym = makeArea({ id: id(3), kind: "fitness", name: "Gym", sortOrder: 0 });
const friends = makeArea({ id: id(4), kind: "relationships", name: "Friends", sortOrder: 3 });
const archived = makeArea({
  id: id(5),
  kind: "clubs",
  archivedAt: instant("2026-02-01T00:00:00Z"),
});
const areas = [school, lab, gym, friends, archived];

describe("resolveAreaId", () => {
  it("source default wins", () => {
    expect(resolveAreaId("Gym session", { defaultLifeAreaId: friends.id }, areas)).toBe(friends.id);
  });

  it("default pointing at an archived or missing area falls through", () => {
    expect(resolveAreaId("Leg day at the gym", { defaultLifeAreaId: archived.id }, areas)).toBe(
      gym.id,
    );
    expect(resolveAreaId("Leg day at the gym", { defaultLifeAreaId: id(9) }, areas)).toBe(gym.id);
  });

  it("keyword maps to the first area of that kind", () => {
    expect(resolveAreaId("CHEM midterm", { defaultLifeAreaId: null }, areas)).toBe(lab.id);
    expect(resolveAreaId("Dinner with Sam", { defaultLifeAreaId: null }, areas)).toBe(friends.id);
  });

  it("matches the prototype's academics words, plurals included", () => {
    for (const title of ["CHEM final exams", "Midterms", "Problem set 4"]) {
      expect(resolveAreaId(title, { defaultLifeAreaId: null }, areas), title).toBe(lab.id);
    }
  });

  it("skips a keyword whose kind has no area, or only archived ones", () => {
    expect(resolveAreaId("Club dinner", { defaultLifeAreaId: null }, areas)).toBe(friends.id);
  });

  it("no match gives null", () => {
    expect(resolveAreaId("Dentist", { defaultLifeAreaId: null }, areas)).toBeNull();
    expect(resolveAreaId("Career fair", { defaultLifeAreaId: null }, areas)).toBeNull();
  });
});

describe("suggestDefaultAreaId", () => {
  it("Canvas suggests the first academics area", () => {
    expect(suggestDefaultAreaId("Student Calendar", "canvas", areas)).toBe(lab.id);
    expect(suggestDefaultAreaId("Student Calendar", "canvas", [gym])).toBeNull();
  });

  it("Google uses keywords on the calendar name", () => {
    expect(suggestDefaultAreaId("Gym schedule", "google", areas)).toBe(gym.id);
    expect(suggestDefaultAreaId("Personal", "google", areas)).toBeNull();
  });
});
