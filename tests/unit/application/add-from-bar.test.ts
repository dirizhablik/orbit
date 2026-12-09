import { beforeEach, describe, expect, it } from "vitest";
import type { StoredEvent } from "@/modules/events/domain/stored-event";
import { wallTimeToInstant } from "@/modules/events/domain";
import type { Actor } from "@/modules/shared/application";
import type { EventId, LocalDate, UserId } from "@/modules/shared/domain";
import { planAdd } from "@/modules/tasks/application/add-from-bar";
import { readAddText } from "@/modules/tasks/domain";
import { BOB, instant, zone } from "../fixtures";
import { FakeProfileRepository, FakeTaskRepository, newProfile, USER_ID } from "./fakes";
import { makeIntegrationDeps } from "./integrations-fakes";

const actor: Actor = { kind: "user", userId: USER_ID };
const NY = zone("America/New_York");
// Wednesday 2026-12-09, 3pm in New York.
const NOW = instant("2026-12-09T20:00:00Z");

const makeDeps = () => ({
  ...makeIntegrationDeps(),
  tasks: new FakeTaskRepository(),
  profiles: new FakeProfileRepository(newProfile({ timeZone: NY })),
});
let deps: ReturnType<typeof makeDeps>;
beforeEach(() => {
  deps = makeDeps();
});

let n = 0;
const event = (
  overrides: Partial<StoredEvent> & { start?: string; end?: string; ownerId?: UserId } = {},
) => {
  const { start = "2026-12-13T15:00:00Z", end = "2026-12-13T16:00:00Z", ...rest } = overrides;
  deps.events.rows.push({
    id: `bbbbbbbb-0000-4000-8000-${String(++n).padStart(12, "0")}` as EventId,
    ownerId: USER_ID,
    title: "Lab",
    timing: { kind: "timed", start: instant(start), end: instant(end), timeZone: NY },
    notes: null,
    location: null,
    meetingLink: null,
    busy: true,
    cancelled: false,
    lifeAreaId: null,
    areaSetByUser: false,
    taskId: null,
    rule: null,
    recurringEventId: null,
    originalStart: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...rest,
  });
};
const plan = (text: string) =>
  planAdd(actor, readAddText(text, { now: NOW, zone: NY, areas: [] }), NOW, deps);

describe("planAdd", () => {
  it("goes to the Inbox without a day, even with a due", async () => {
    expect(await plan("call mom")).toEqual({ kind: "inbox" });
    expect(await plan("essay due friday")).toEqual({ kind: "inbox" });
  });

  it("places a free day and time with no overlaps", async () => {
    expect(await plan("gym sunday 10am 1h")).toEqual({
      kind: "slot",
      start: wallTimeToInstant("2026-12-13" as LocalDate, 600, NY),
      end: "2026-12-13T16:00:00Z",
      overlaps: [],
    });
  });

  it("reports the event it overlaps; a touching event is not an overlap", async () => {
    event(); // Sunday 10-11am
    event({ title: "Before", start: "2026-12-13T14:00:00Z", end: "2026-12-13T15:00:00Z" });
    expect(await plan("gym sunday 10am 1h")).toMatchObject({
      kind: "slot",
      overlaps: [{ title: "Lab" }],
    });
  });

  it("finds the first free slot when there is no time, or says the day is full", async () => {
    event({ start: "2026-12-13T14:00:00Z", end: "2026-12-13T15:00:00Z" });
    expect(await plan("gym sunday")).toMatchObject({ start: "2026-12-13T15:00:00Z", overlaps: [] });
    event({ start: "2026-12-13T00:00:00Z", end: "2026-12-14T12:00:00Z" });
    expect(await plan("gym sunday")).toEqual({ kind: "full" });
  });

  it("is past for a time earlier today, and for an earlier day", async () => {
    expect(await plan("study today 1pm")).toEqual({ kind: "past" });
    expect(await plan("study today 4pm")).toMatchObject({ kind: "slot" });
  });

  it("refuses a block that runs past midnight", async () => {
    expect(await plan("party sunday 11pm 2h")).toEqual({ kind: "midnight" });
    expect(await plan("party midnight")).toEqual({ kind: "midnight" });
  });

  it("starts 'tonight' at 6pm or later", async () => {
    expect(await plan("read tonight")).toMatchObject({
      kind: "slot",
      start: "2026-12-09T23:00:00Z",
    });
  });

  it("ignores all-day and free events, and expands series", async () => {
    event({
      timing: { kind: "all_day", startDate: "2026-12-13", endDate: "2026-12-14" } as never,
    });
    event({ busy: false });
    expect(await plan("gym sunday 10am 1h")).toMatchObject({ overlaps: [] });
    event({
      title: "Weekly",
      start: "2026-12-06T15:00:00Z",
      end: "2026-12-06T16:00:00Z",
      rule: { freq: "weekly", interval: 1, days: ["SU"], weekStart: "MO", end: { kind: "never" } },
    });
    expect(await plan("gym sunday 10am 1h")).toMatchObject({ overlaps: [{ title: "Weekly" }] });
  });

  it("ignores another user's events", async () => {
    event({ ownerId: BOB as UserId });
    expect(await plan("gym sunday 10am 1h")).toMatchObject({ overlaps: [] });
  });
});
