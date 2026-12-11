import { describe, expect, it } from "vitest";
import type { SuggestionLogRow } from "@/modules/basics/application";
import { answerRoutineSuggestion, getRoutine } from "@/modules/basics/application";
import { DEFAULT_ROUTINE } from "@/modules/basics/domain";
import type { Actor } from "@/modules/shared/application";
import { DomainError, type Instant, type UserId } from "@/modules/shared/domain";
import {
  FakeBasicsRepository,
  FakeLifeAreaRepository,
  FakeProfileRepository,
  newProfile,
  USER_ID,
} from "./fakes";

const actor: Actor = { kind: "user", userId: USER_ID };
// 23:30 Saturday in New York is already Sunday in UTC: the log follows the profile zone.
const AT = "2026-12-06T04:30:00.000Z" as Instant;

function setup() {
  const logged: SuggestionLogRow[] = [];
  const basics = new FakeBasicsRepository();
  basics.log = {
    ...basics.log,
    add: async (_u: UserId, row: SuggestionLogRow) => void logged.push(row),
  };
  const hiddenKeys: string[] = [];
  const deps = {
    basics,
    areas: new FakeLifeAreaRepository(),
    profiles: new FakeProfileRepository(newProfile({ timeZone: "America/New_York" as never })),
    hidden: {
      list: async () => hiddenKeys,
      add: async (_u: UserId, key: string) => void hiddenKeys.push(key),
    },
    warn: () => {},
  };
  return { deps, logged, hiddenKeys };
}

describe("answerRoutineSuggestion", () => {
  it("Make it usual saves the time, hides the id and logs routine accepted with no text", async () => {
    const { deps, logged, hiddenKeys } = setup();
    await answerRoutineSuggestion(actor, { meal: "lunch", minute: 810, accept: true }, deps, AT);
    expect((await getRoutine(actor, deps)).meals).toEqual({ ...DEFAULT_ROUTINE.meals, lunch: 810 });
    expect(hiddenKeys).toEqual(["routine:lunch:810"]);
    expect(logged).toEqual([
      {
        kind: "routine",
        lifeAreaId: null,
        weekday: 6,
        hour: 23,
        date: "2026-12-05",
        outcome: "accepted",
      },
    ]);
  });

  it("Not now keeps the routine, hides the id and logs dismissed", async () => {
    const { deps, logged, hiddenKeys } = setup();
    await answerRoutineSuggestion(actor, { meal: "lunch", minute: 810, accept: false }, deps, AT);
    expect(await getRoutine(actor, deps)).toEqual(DEFAULT_ROUTINE);
    expect(hiddenKeys).toEqual(["routine:lunch:810"]);
    expect(logged[0]).toMatchObject({ kind: "routine", outcome: "dismissed" });
  });

  it("refuses a time off the 15-minute step and changes nothing", async () => {
    const { deps, hiddenKeys } = setup();
    await expect(
      answerRoutineSuggestion(actor, { meal: "lunch", minute: 812, accept: true }, deps, AT),
    ).rejects.toBeInstanceOf(DomainError);
    expect(hiddenKeys).toEqual([]);
  });
});
