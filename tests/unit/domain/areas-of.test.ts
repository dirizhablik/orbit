import { describe, expect, it } from "vitest";
import { answerNames } from "@/components/editor/area-answer";
import { oneExtra } from "@/infrastructure/db/mappers";
import { areaIdsOf, EventPatchSchema, extrasFor } from "@/modules/events/domain";
import type { LifeAreaId } from "@/modules/shared/domain";
import { makeArea } from "../fixtures";

const A = "11111111-1111-4111-8111-111111111111" as LifeAreaId;
const B = "22222222-2222-4222-8222-222222222222" as LifeAreaId;
const C = "33333333-3333-4333-8333-333333333333" as LifeAreaId;

describe("an event's areas", () => {
  it("extrasFor drops the main, duplicates, and everything without a main", () => {
    expect(extrasFor(A, [B, A, C, B])).toEqual([B, C]);
    expect(extrasFor(null, [B])).toEqual([]);
  });
  it("areaIdsOf lists the main first, then the extras", () => {
    expect(areaIdsOf({ lifeAreaId: A, alsoLifeAreaIds: [B, C] })).toEqual([A, B, C]);
    expect(areaIdsOf({ lifeAreaId: null, alsoLifeAreaIds: [] })).toEqual([]);
  });
  it("EventPatchSchema refuses an extra that is the main, a duplicate, or extras without lifeAreaId", () => {
    expect(EventPatchSchema.safeParse({ lifeAreaId: A, alsoLifeAreaIds: [A] }).success).toBe(false);
    expect(EventPatchSchema.safeParse({ lifeAreaId: A, alsoLifeAreaIds: [B, B] }).success).toBe(
      false,
    );
    expect(EventPatchSchema.safeParse({ alsoLifeAreaIds: [B] }).success).toBe(false);
    expect(EventPatchSchema.safeParse({ lifeAreaId: A, alsoLifeAreaIds: [B, C] }).success).toBe(
      true,
    );
  });
  it("answerNames joins with commas and a final and", () => {
    const areas = [
      makeArea({ id: A, name: "School" }),
      makeArea({ id: B, name: "Friends" }),
      makeArea({ id: C, name: "Health" }),
    ];
    expect(answerNames(areas, [A])).toBe("School");
    expect(answerNames(areas, [A, B])).toBe("School and Friends");
    expect(answerNames(areas, [A, B, C])).toBe("School, Friends and Health");
  });
  it("the one-column storage refuses more than one extra", () => {
    expect(oneExtra([])).toBeNull();
    expect(oneExtra([B])).toBe(B);
    expect(() => oneExtra([B, C])).toThrow("At most one extra area");
  });
});
