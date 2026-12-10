import { describe, expect, it } from "vitest";
import type { SuggestionLogRow } from "@/modules/basics/application";
import { answerTrack } from "@/modules/insights/application";
import { DEFAULT_LIFE_AREAS } from "@/modules/life-areas/domain";
import type { Actor } from "@/modules/shared/application";
import { DomainError, type Instant, type UserId } from "@/modules/shared/domain";
import {
  FakeBasicsRepository,
  FakeHabitRepository,
  FakeLifeAreaRepository,
  FakeProfileRepository,
  newProfile,
  NOW,
  USER_ID,
} from "./fakes";

const actor: Actor = { kind: "user", userId: USER_ID };
const OTHER = "00000000-0000-4000-8000-0000000000ff" as UserId;
// Saturday 23:30 in New York is Sunday 04:30 UTC: weekday and hour follow the profile zone.
const AT = "2026-12-06T04:30:00.000Z" as Instant;

async function setup() {
  const areas = new FakeLifeAreaRepository();
  await areas.insertMany(USER_ID, DEFAULT_LIFE_AREAS, NOW);
  await areas.insertMany(OTHER, DEFAULT_LIFE_AREAS, NOW);
  const logged: SuggestionLogRow[] = [];
  const basics = new FakeBasicsRepository();
  basics.log = {
    ...basics.log,
    add: async (_u: UserId, row: SuggestionLogRow) => void logged.push(row),
  };
  const hiddenKeys: string[] = [];
  const warned: Array<[string, { code: string }]> = [];
  const deps = {
    warn: (event: string, fields: { code: string }) => void warned.push([event, fields]),
    areas,
    basics,
    habits: new FakeHabitRepository(),
    profiles: new FakeProfileRepository(newProfile({ timeZone: "America/New_York" as never })),
    hidden: {
      list: async () => hiddenKeys,
      add: async (_u: UserId, key: string) => void hiddenKeys.push(key),
      listAll: async () => [],
    },
  };
  const area = (await areas.list(USER_ID))[0]!;
  const input = (extra: object = {}) => ({
    key: `track:${area.id}:practice`,
    accept: true,
    areaId: area.id,
    title: "Practice",
    perWeek: 2,
    ...extra,
  });
  return { deps, area, input, logged, hiddenKeys, warned };
}

describe("answerTrack", () => {
  it("Track it creates the habit, hides the key and logs accepted in the profile zone", async () => {
    const { deps, area, input, logged, hiddenKeys } = await setup();
    await answerTrack(actor, input(), deps, AT);
    expect(await deps.habits.list(USER_ID)).toMatchObject([
      {
        lifeAreaId: area.id,
        title: "Practice",
        keyword: "Practice",
        cadence: { kind: "per_week", times: 2 },
        counting: "events",
        active: true,
      },
    ]);
    expect(hiddenKeys).toEqual([`track:${area.id}:practice`]);
    expect(logged).toEqual([
      {
        kind: "habit_track",
        lifeAreaId: area.id,
        weekday: 6,
        hour: 23,
        date: "2026-12-05",
        outcome: "accepted",
      },
    ]);
  });

  it("Not now hides the key and logs dismissed without a habit", async () => {
    const { deps, input, logged, hiddenKeys } = await setup();
    await answerTrack(actor, input({ accept: false }), deps, AT);
    expect(await deps.habits.list(USER_ID)).toEqual([]);
    expect(hiddenKeys).toHaveLength(1);
    expect(logged[0]!.outcome).toBe("dismissed");
  });

  it("refuses another user's or an archived area, and a key of another area", async () => {
    const { deps, area, input, hiddenKeys } = await setup();
    const theirs = (await deps.areas.list(OTHER))[0]!;
    await expect(
      answerTrack(actor, input({ areaId: theirs.id, key: `track:${theirs.id}:x` }), deps, AT),
    ).rejects.toMatchObject({ code: "not_found" });
    await expect(
      answerTrack(actor, input({ key: `track:${theirs.id}:practice` }), deps, AT),
    ).rejects.toMatchObject({ code: "validation_failed" });
    await deps.areas.archive(USER_ID, area.id, NOW);
    await expect(answerTrack(actor, input(), deps, AT)).rejects.toMatchObject({
      code: "not_found",
    });
    expect(hiddenKeys).toEqual([]);
    expect(await deps.habits.list(USER_ID)).toEqual([]);
  });

  it("a failed log write warns with the code only and the answer still stands", async () => {
    const { deps, input, hiddenKeys, warned } = await setup();
    deps.basics.log = {
      ...deps.basics.log,
      add: async () => {
        throw new DomainError("storage_failed", "Suggestion log failed: 500");
      },
    };
    await expect(answerTrack(actor, input(), deps, AT)).resolves.toBeUndefined();
    expect(await deps.habits.list(USER_ID)).toHaveLength(1);
    expect(hiddenKeys).toHaveLength(1);
    expect(warned).toEqual([["habits.track_log_failed", { code: "storage_failed" }]]);
  });
});
