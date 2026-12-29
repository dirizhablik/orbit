import { beforeEach, describe, expect, it } from "vitest";
import {
  answerArea,
  backfillGuesses,
  guessForTitles,
} from "@/modules/area-guess/application/use-cases";
import { createEvent, updateEvent } from "@/modules/events/application";
import type { StoredEvent } from "@/modules/events/domain/stored-event";
import { setCalendarSources } from "@/modules/integrations/application/connect";
import { syncConnection } from "@/modules/integrations/application/sync";
import type { Actor } from "@/modules/shared/application";
import {
  DomainError,
  TaskIdSchema,
  type EventId,
  type Instant,
  type LifeAreaId,
  type TimeZoneId,
  type UserId,
} from "@/modules/shared/domain";
import { BOB, makeArea } from "../fixtures";
import { NOW, USER_ID } from "./fakes";
import { makeIntegrationDeps, seedImported, type FakeIntegrationDeps } from "./integrations-fakes";

const actor: Actor = { kind: "user", userId: USER_ID };
const GYM = makeArea({ ownerId: USER_ID, name: "Gym", kind: "fitness" });
const WORK = makeArea({
  id: "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d" as LifeAreaId,
  ownerId: USER_ID,
  name: "Work",
  kind: "career",
  sortOrder: 1,
});
const OLD = makeArea({
  id: "2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e" as LifeAreaId,
  ownerId: USER_ID,
  name: "Old",
  kind: "custom",
  archivedAt: NOW,
});
const BOBS = makeArea({ id: "3c4d5e6f-7a8b-4c9d-8e0f-2a3b4c5d6e7f" as LifeAreaId, ownerId: BOB });

const UTC = "UTC" as TimeZoneId;
const timed = { kind: "timed", start: "2026-12-07T15:00:00Z", end: "2026-12-07T16:00:00Z" };
const newEvent = (title: string, lifeAreaId: LifeAreaId | null = null) => ({
  title,
  timing: timed,
  lifeAreaId,
  location: null,
  meetingLink: null,
  notes: null,
  busy: true,
});

let deps: FakeIntegrationDeps;
beforeEach(async () => {
  deps = makeIntegrationDeps();
  deps.areas.rows = [GYM, WORK, OLD, BOBS];
  // "deadlift" means Gym; area names mean nothing (zero vectors) unless set.
  deps.embedder.vectors.set("deadlift", [1, 0, 0]);
  deps.embedder.vectors.set("squats", [0.95, 0.31, 0]);
  deps.embedder.vectors.set("standup", [0, 1, 0]);
});

const row = (id: EventId) => deps.events.rows.find((e) => e.id === id)!;
const areasOf = (e: StoredEvent) => [e.lifeAreaId, e.alsoLifeAreaIds, e.areaGuess, e.areaSetByUser];

/** An Orbit one-off stored as if made before guessing existed (no guess yet). */
function seedOrbit(title: string, extra: Partial<StoredEvent & { ownerId: UserId }> = {}): EventId {
  const id = deps.events.newId();
  deps.events.rows.push({
    id,
    ownerId: USER_ID,
    title,
    timing: {
      kind: "timed",
      start: timed.start as Instant,
      end: timed.end as Instant,
      timeZone: UTC,
    },
    notes: null,
    location: null,
    meetingLink: null,
    busy: true,
    cancelled: false,
    lifeAreaId: null,
    alsoLifeAreaIds: [],
    areaGuess: null,
    areaSetByUser: false,
    taskId: null,
    rule: null,
    recurringEventId: null,
    originalStart: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...extra,
  });
  return id;
}

async function exampleFor(title: string, lifeAreaId: LifeAreaId | null, vector = [1, 0, 0]) {
  await deps.examples.upsert(USER_ID, { title, lifeAreaId, alsoLifeAreaIds: [], vector });
}

describe("guessForTitles", () => {
  it("embeds the titles without an exact example and the active area names, in one call", async () => {
    await exampleFor("squats", GYM.id, [0.95, 0.31, 0]);
    const ids = [deps.events.newId(), deps.events.newId(), deps.events.newId()];
    const guesses = await guessForTitles(
      USER_ID,
      [
        { id: ids[0]!, title: "deadlift", defaultLifeAreaId: null },
        { id: ids[1]!, title: "Squats!", defaultLifeAreaId: null },
        { id: ids[2]!, title: "deadlift", defaultLifeAreaId: null },
      ],
      deps,
    );
    expect(deps.embedder.calls).toEqual([["deadlift", "Gym", "Work"]]);
    expect(guesses.get(ids[0]!)).toEqual({
      lifeAreaId: GYM.id,
      alsoLifeAreaIds: [],
      guess: "confident",
    });
    expect(guesses.get(ids[1]!)).toEqual({
      lifeAreaId: GYM.id,
      alsoLifeAreaIds: [],
      guess: "confident",
    });
    expect(guesses.get(ids[2]!)).toEqual(guesses.get(ids[0]!));
  });

  it("with the embedder down still guesses from examples, defaults and keywords, and logs the code once", async () => {
    deps.embedder.down = true;
    const [a, b] = [deps.events.newId(), deps.events.newId()];
    const guesses = await guessForTitles(
      USER_ID,
      [
        { id: a, title: "gym session", defaultLifeAreaId: null },
        { id: b, title: "deadlift", defaultLifeAreaId: WORK.id },
      ],
      deps,
    );
    expect(guesses.get(a)).toEqual({
      lifeAreaId: GYM.id,
      alsoLifeAreaIds: [],
      guess: "confident",
    });
    expect(guesses.get(b)).toEqual({
      lifeAreaId: WORK.id,
      alsoLifeAreaIds: [],
      guess: "confident",
    });
    expect(deps.warn).toHaveBeenCalledExactlyOnceWith("area_guess.embedder_unavailable", {
      code: "unavailable",
    });
  });

  it("with the embedder down, a title only meaning could sort stays unguessed, so backfill retries it", async () => {
    deps.embedder.down = true;
    const id = deps.events.newId();
    const guesses = await guessForTitles(
      USER_ID,
      [{ id, title: "zqx plover", defaultLifeAreaId: null }],
      deps,
    );
    expect(guesses.get(id)).toEqual({ lifeAreaId: null, alsoLifeAreaIds: [], guess: null });
    deps.embedder.down = false;
    const again = await guessForTitles(
      USER_ID,
      [{ id, title: "zqx plover", defaultLifeAreaId: null }],
      deps,
    );
    expect(again.get(id)?.guess).not.toBeNull();
  });

  it("no items: nothing is read or embedded", async () => {
    expect(await guessForTitles(USER_ID, [], deps)).toEqual(new Map());
    expect(deps.embedder.calls).toEqual([]);
  });
});

describe("guessing when an event is made or renamed", () => {
  it("a new event without an area gets Orbit's guess; one with an area is the user's", async () => {
    await exampleFor("squats", GYM.id, [0.95, 0.31, 0]);
    const { id } = await createEvent(actor, newEvent("deadlift"), deps);
    expect(areasOf(row(id))).toEqual([GYM.id, [], "confident", false]);

    deps.embedder.calls = [];
    const mine = await createEvent(actor, newEvent("deadlift", WORK.id), deps);
    expect(areasOf(row(mine.id))).toEqual([WORK.id, [], null, true]);
    expect(deps.embedder.calls).toEqual([]);
  });

  it("an edited title is guessed again; the same title or another field is not", async () => {
    await exampleFor("squats", GYM.id, [0.95, 0.31, 0]);
    const id = seedOrbit("standup", { areaGuess: "none" });
    await updateEvent(actor, { target: { kind: "event", id }, patch: { title: "deadlift" } }, deps);
    expect(areasOf(row(id))).toEqual([GYM.id, [], "confident", false]);

    deps.embedder.calls = [];
    await updateEvent(actor, { target: { kind: "event", id }, patch: { title: "deadlift" } }, deps);
    await updateEvent(actor, { target: { kind: "event", id }, patch: { notes: "x" } }, deps);
    expect(deps.embedder.calls).toEqual([]);
  });

  it("renaming an event whose area the user set keeps the user's area", async () => {
    const id = seedOrbit("standup", { lifeAreaId: WORK.id, areaSetByUser: true });
    await updateEvent(actor, { target: { kind: "event", id }, patch: { title: "deadlift" } }, deps);
    expect(areasOf(row(id))).toEqual([WORK.id, [], null, true]);
    expect(deps.embedder.calls).toEqual([]);
  });

  it("a guess that fails never fails the save, and leaves the guess empty for the backfill", async () => {
    deps.examples.list = async () => {
      throw new DomainError("storage_failed", "area_examples read failed: 08006");
    };
    const { id } = await createEvent(actor, newEvent("deadlift"), deps);
    expect(areasOf(row(id))).toEqual([null, [], null, false]);
    expect(deps.warn).toHaveBeenCalledWith("area_guess.failed", { code: "storage_failed" });
  });
});

describe("Google sync", () => {
  async function seedGoogle(defaultLifeAreaId: LifeAreaId | null = null) {
    const connection = await deps.connections.upsert(USER_ID, "google", "sam@example.com", NOW);
    await deps.secrets.put(USER_ID, connection.id, "refresh-1");
    await deps.sources.upsertMany(USER_ID, connection.id, [
      {
        externalId: "primary",
        name: "primary",
        color: null,
        timeZone: null,
        included: true,
        defaultLifeAreaId,
      },
    ]);
    deps.google.calendars = [
      { externalId: "primary", name: "primary", color: null, primary: true, timeZone: UTC },
    ];
    return connection;
  }
  const gEvent = (id: string, summary: string, day = 7) => ({
    id,
    iCalUID: `${id}@google.com`,
    summary,
    start: { dateTime: `2026-12-${String(day).padStart(2, "0")}T15:00:00Z` },
    end: { dateTime: `2026-12-${String(day).padStart(2, "0")}T16:00:00Z` },
  });
  const byTitle = (title: string) => deps.events.rows.find((e) => e.title === title)!;

  it("guesses only the new events, all of a batch in one embed call", async () => {
    const google = await seedGoogle(WORK.id);
    deps.google.pages.set("primary", [
      { items: [gEvent("a", "deadlift"), gEvent("b", "standup", 8)], nextSyncToken: "t1" },
      { items: [gEvent("a", "deadlift"), gEvent("c", "squats", 9)], nextSyncToken: "t2" },
    ]);

    await syncConnection(USER_ID, google.id, deps, NOW);
    expect(deps.embedder.calls).toEqual([["deadlift", "standup", "Gym", "Work"]]);
    // The calendar's default is primary; meaning can't replace it.
    expect(areasOf(byTitle("deadlift"))).toEqual([WORK.id, [], "confident", false]);

    await syncConnection(USER_ID, google.id, deps, "2026-12-04T11:00:00Z" as Instant);
    expect(deps.embedder.calls.at(-1)).toEqual(["squats", "Gym", "Work"]);
    expect(deps.embedder.calls).toHaveLength(2);
  });

  it("a failed guess never fails the sync: the events come in and wait for the backfill", async () => {
    const google = await seedGoogle();
    deps.examples.list = async () => {
      throw new DomainError("storage_failed", "area_examples read failed: 08006");
    };
    deps.google.pages.set("primary", [{ items: [gEvent("a", "deadlift")], nextSyncToken: "t1" }]);

    expect(await syncConnection(USER_ID, google.id, deps, NOW)).toEqual({
      changed: true,
      failure: null,
    });
    expect(byTitle("deadlift").areaGuess).toBeNull();
    expect(deps.warn).toHaveBeenCalledWith("area_guess.import_failed", { code: "storage_failed" });
  });

  it("a Canvas calendar's new default applies as is; its items are never guessed", async () => {
    const canvas = await deps.connections.upsert(USER_ID, "canvas", null, NOW);
    await deps.sources.upsertMany(USER_ID, canvas.id, [
      {
        externalId: "feed",
        name: "Canvas",
        color: null,
        timeZone: null,
        included: true,
        defaultLifeAreaId: null,
      },
    ]);
    const feed = deps.sources.rows.find((s) => s.externalId === "feed")!;
    const id = await seedImported(deps, feed, "x", { title: "deadlift" });

    await setCalendarSources(
      actor,
      [{ sourceId: feed.id, included: true, defaultLifeAreaId: WORK.id }],
      deps,
      NOW,
    );
    expect(areasOf(row(id))).toEqual([WORK.id, [], null, false]);
    expect(await backfillGuesses(USER_ID, deps)).toEqual({ guessed: 0 });
    expect(deps.embedder.calls).toEqual([]);
  });

  // Review Focus 3: an answer isn't an edit, so an imported event still behaves as unedited.
  it("answering an imported event keeps its stamp; a replacing Google copy gets the user's areas back", async () => {
    const google = await seedGoogle();
    const gSource = deps.sources.rows.find((s) => s.externalId === "primary")!;
    const imported = await seedImported(deps, gSource, "g1", { title: "deadlift" });
    await answerArea(
      actor,
      { eventId: imported, lifeAreaId: WORK.id, alsoLifeAreaIds: [GYM.id] },
      deps,
    );
    expect(row(imported).updatedAt).toBe(row(imported).createdAt);
    expect(areasOf(row(imported))).toEqual([WORK.id, [GYM.id], null, true]);

    // A Canvas copy the user sorted stays unedited, so its Google class replaces it, sorted the same.
    const canvas = await deps.connections.upsert(USER_ID, "canvas", null, NOW);
    await deps.sources.upsertMany(USER_ID, canvas.id, [
      {
        externalId: "feed",
        name: "Canvas",
        color: null,
        timeZone: null,
        included: true,
        defaultLifeAreaId: null,
      },
    ]);
    const feed = deps.sources.rows.find((s) => s.externalId === "feed")!;
    const copy = await seedImported(deps, feed, "c1", {
      title: "Databases",
      timing: {
        kind: "timed",
        start: "2026-12-06T15:00:00.000Z" as Instant,
        end: "2026-12-06T16:00:00.000Z" as Instant,
        timeZone: UTC,
      },
    });
    await answerArea(actor, { eventId: copy, lifeAreaId: GYM.id, alsoLifeAreaIds: [] }, deps);
    expect(row(copy).updatedAt).toBe(row(copy).createdAt);
    deps.google.pages.set("primary", [
      {
        items: [gEvent("db", "Databases", 6)],
        nextSyncToken: "t",
      },
    ]);

    await syncConnection(USER_ID, google.id, deps, NOW);

    expect(deps.events.rows.some((e) => e.id === copy)).toBe(false);
    const replacement = deps.events.rows.find((e) => e.title === "Databases")!;
    expect(areasOf(replacement)).toEqual([GYM.id, [], "confident", false]);
  });
});

describe("answerArea", () => {
  it("sets the user's areas, saves the example, and re-sorts the same title's unsorted events", async () => {
    deps.embedder.vectors.set("Deadlift", [0.9, 0.1, 0]); // the vector is the title as written
    const answered = seedOrbit("Deadlift", { lifeAreaId: WORK.id, areaGuess: "unsure" });
    const same = seedOrbit("deadlift!", { lifeAreaId: WORK.id, areaGuess: "unsure" });
    const set = seedOrbit("DEADLIFT", { lifeAreaId: WORK.id, areaSetByUser: true });
    const other = seedOrbit("standup", { lifeAreaId: WORK.id, areaGuess: "confident" });
    const block = seedOrbit("deadlift", { taskId: TaskIdSchema.parse(crypto.randomUUID()) });

    const result = await answerArea(
      actor,
      { eventId: answered, lifeAreaId: GYM.id, alsoLifeAreaIds: [WORK.id] },
      deps,
    );

    expect(result).toEqual({ updated: 2 });
    expect(areasOf(row(answered))).toEqual([GYM.id, [WORK.id], null, true]);
    expect(areasOf(row(same))).toEqual([GYM.id, [WORK.id], "confident", false]);
    expect(areasOf(row(set))).toEqual([WORK.id, [], null, true]);
    expect(areasOf(row(other))).toEqual([WORK.id, [], "confident", false]);
    expect(areasOf(row(block))).toEqual([null, [], null, false]); // a task's block follows its task
    expect(await deps.examples.list(USER_ID)).toEqual([
      { title: "deadlift", lifeAreaId: GYM.id, alsoLifeAreaIds: [WORK.id], vector: [0.9, 0.1, 0] },
    ]);
  });

  it("sorting an event into four areas teaches all four", async () => {
    const extra = [4, 5, 6].map((n) =>
      makeArea({
        id: `00000000-0000-4000-8000-00000000000${n}` as LifeAreaId,
        ownerId: USER_ID,
        name: `A${n}`,
        kind: "custom",
        sortOrder: n,
      }),
    );
    deps.areas.rows = [GYM, ...extra];
    const id = seedOrbit("Retreat");
    await answerArea(
      actor,
      { eventId: id, lifeAreaId: GYM.id, alsoLifeAreaIds: extra.map((a) => a.id) },
      deps,
    );
    const [saved] = await deps.examples.list(USER_ID);
    expect(saved!.alsoLifeAreaIds).toHaveLength(3);
    expect(areasOf(row(id))[1]).toHaveLength(3);
  });
  it("✕ (no area) is an answer too, and the newest answer for a title wins", async () => {
    const id = seedOrbit("standup");
    await answerArea(actor, { eventId: id, lifeAreaId: WORK.id, alsoLifeAreaIds: [] }, deps);
    await answerArea(actor, { eventId: id, lifeAreaId: null, alsoLifeAreaIds: [] }, deps);
    expect(areasOf(row(id))).toEqual([null, [], null, true]);
    expect(await deps.examples.list(USER_ID)).toEqual([
      { title: "standup", lifeAreaId: null, alsoLifeAreaIds: [], vector: [0, 1, 0] },
    ]);
  });

  it("a failed example save doesn't fail the answer, which is already saved", async () => {
    const id = seedOrbit("deadlift", { lifeAreaId: WORK.id, areaGuess: "unsure" });
    deps.examples.upsert = async () => {
      throw new DomainError("storage_failed", "area_examples write failed: 08006");
    };
    const result = await answerArea(
      actor,
      { eventId: id, lifeAreaId: GYM.id, alsoLifeAreaIds: [] },
      deps,
    );
    expect(result).toEqual({ updated: 1 });
    expect(areasOf(row(id))).toEqual([GYM.id, [], null, true]);
    expect(deps.warn).toHaveBeenCalledWith("area_guess.learn_failed", { code: "storage_failed" });
  });

  it("with the embedder down, the example is saved with an empty vector", async () => {
    deps.embedder.down = true;
    const id = seedOrbit("deadlift");
    await answerArea(actor, { eventId: id, lifeAreaId: GYM.id, alsoLifeAreaIds: [] }, deps);
    expect((await deps.examples.list(USER_ID))[0]!.vector).toEqual([]);
    expect(deps.warn).toHaveBeenCalledWith("area_guess.embedder_unavailable", {
      code: "unavailable",
    });
  });

  it("refuses another user's event, bad areas and an also equal to the primary", async () => {
    const mine = seedOrbit("deadlift");
    const theirs = seedOrbit("deadlift", { ownerId: BOB });
    const answer = (input: object) =>
      answerArea(
        actor,
        { eventId: mine, lifeAreaId: GYM.id, alsoLifeAreaIds: [], ...input },
        deps,
      ).catch((e: unknown) => (e as DomainError).code);

    expect(await answer({ eventId: theirs })).toBe("not_found");
    expect(await answer({ alsoLifeAreaIds: [GYM.id] })).toBe("validation_failed");
    expect(await answer({ lifeAreaId: null, alsoLifeAreaIds: [WORK.id] })).toBe(
      "validation_failed",
    );
    expect(await answer({ lifeAreaId: OLD.id })).toBe("validation_failed");
    expect(await answer({ lifeAreaId: BOBS.id })).toBe("validation_failed");
    expect(await answer({ extra: 1 })).toBe("validation_failed");
    expect(
      await answerArea(null, { eventId: mine, lifeAreaId: null, alsoLifeAreaIds: [] }, deps).catch(
        (e: unknown) => (e as DomainError).code,
      ),
    ).toBe("unauthenticated");
    expect(areasOf(row(mine))).toEqual([null, [], null, false]);
    expect(await deps.examples.list(USER_ID)).toEqual([]);
  });
});

describe("backfillGuesses", () => {
  it("guesses each unsorted event once, 100 per embed call", async () => {
    const ids = Array.from({ length: 150 }, (_, i) => seedOrbit(`standup ${i}`));
    const sorted = seedOrbit("deadlift", { lifeAreaId: GYM.id, areaGuess: "confident" });

    expect(await backfillGuesses(USER_ID, deps)).toEqual({ guessed: 150 });
    expect(deps.embedder.calls.map((c) => c.length)).toEqual([102, 52]); // titles + 2 area names
    expect(ids.every((id) => row(id).areaGuess === "none")).toBe(true);
    expect(row(sorted).areaGuess).toBe("confident");

    expect(await backfillGuesses(USER_ID, deps)).toEqual({ guessed: 0 });
    expect(deps.embedder.calls).toHaveLength(2);
  });

  it("logs an embedder that is down once per pass", async () => {
    deps.embedder.down = true;
    Array.from({ length: 150 }, (_, i) => seedOrbit(`standup ${i}`));
    expect(await backfillGuesses(USER_ID, deps)).toEqual({ guessed: 150 });
    expect(deps.warn).toHaveBeenCalledOnce();
  });
});
