import { describe, expect, it } from "vitest";
import { firstChangeDate, planHref } from "@/components/ask/plan-nav";
import type { AssistantAction } from "@/modules/assistant/domain/answer";
import type { LocalDate, TimeZoneId } from "@/modules/shared/domain";

const d = (s: string) => s as LocalDate;
const at = (pathname: string, search = "") => ({ pathname, search: new URLSearchParams(search) });
const TODAY = d("2027-01-05");

describe("planHref", () => {
  it("stays on a week that holds the change, moves to the week that does", () => {
    const week = at("/week", "start=2027-01-04");
    expect(planHref(week, d("2027-01-09"), TODAY, "monday", false)).toBeNull();
    expect(planHref(week, d("2027-01-12"), TODAY, "monday", false)).toBe("/week?start=2027-01-11");
    expect(planHref(week, d("2027-01-12"), TODAY, "sunday", false)).toBe("/week?start=2027-01-10");
  });

  it("the day view: null for the shown day, else / for today or ?date=", () => {
    expect(planHref(at("/"), TODAY, TODAY, "monday", true)).toBeNull();
    expect(planHref(at("/", "date=2027-01-09"), d("2027-01-09"), TODAY, "monday", true)).toBeNull();
    expect(planHref(at("/", "date=2027-01-09"), TODAY, TODAY, "monday", true)).toBe("/");
    expect(planHref(at("/"), d("2027-01-09"), TODAY, "monday", true)).toBe("/?date=2027-01-09");
  });

  it("the month view stays", () => {
    expect(
      planHref(at("/week", "view=month&month=2027-01"), d("2027-03-01"), TODAY, "monday", false),
    ).toBeNull();
  });

  it("any other page: the day on a phone, the week on a laptop", () => {
    const date = d("2027-01-09");
    expect(planHref(at("/settings"), date, TODAY, "monday", true)).toBe("/?date=2027-01-09");
    expect(planHref(at("/settings"), date, TODAY, "monday", false)).toBe("/week?start=2027-01-04");
    expect(planHref(at("/settings"), date, TODAY, "sunday", false)).toBe("/week?start=2027-01-03");
  });
});

const NY = "America/New_York" as TimeZoneId;
const I = (s: string) => s as never;
const add = (start: string): AssistantAction => ({
  label: "Add",
  kind: "add_event",
  event: { title: "x", start: I(start), end: I(start), lifeAreaId: null },
});

describe("firstChangeDate", () => {
  it("a move from Fri to Sat gives Fri", () => {
    const move = {
      label: "Move",
      kind: "edit_event",
      start: I("2027-01-09T15:00:00.000Z"),
      end: I("2027-01-09T16:00:00.000Z"),
      was: { start: I("2027-01-08T15:00:00.000Z"), end: I("2027-01-08T16:00:00.000Z") },
    } as unknown as AssistantAction;
    expect(firstChangeDate([move], {}, NY)).toBe("2027-01-08");
  });

  it("ignores applied actions", () => {
    const actions = [add("2027-01-08T15:00:00.000Z"), add("2027-01-10T15:00:00.000Z")];
    expect(firstChangeDate(actions, { 0: "Added" }, NY)).toBe("2027-01-10");
  });

  it("is null for a skip with no time and for an add_task", () => {
    const skip = { label: "Skip", kind: "cancel_event", was: null } as unknown as AssistantAction;
    const task = {
      label: "Task",
      kind: "add_task",
      title: "t",
      lifeAreaId: null,
    } as AssistantAction;
    expect(firstChangeDate([skip, task], {}, NY)).toBeNull();
  });

  it("counts a time on its local date, not the UTC one", () => {
    const tokyo = "Asia/Tokyo" as TimeZoneId;
    expect(firstChangeDate([add("2027-01-08T15:30:00.000Z")], {}, tokyo)).toBe("2027-01-09");
    const la = "America/Los_Angeles" as TimeZoneId;
    expect(firstChangeDate([add("2027-01-01T03:00:00.000Z")], {}, la)).toBe("2026-12-31");
  });
});
