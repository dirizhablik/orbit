import { describe, expect, it } from "vitest";
import { canvasItemToDraft, type CanvasIcalItem } from "@/modules/integrations/domain";
import { LocalDateSchema } from "@/modules/shared/domain";
import { instant, zone } from "../fixtures";

const chicago = zone("America/Chicago");
const date = (value: string) => LocalDateSchema.parse(value);
const base = { description: null, url: null, end: null };

describe("canvasItemToDraft", () => {
  it("assignment with a due time becomes an instant task", () => {
    const item: CanvasIcalItem = {
      ...base,
      uid: "event-assignment-90001",
      summary: "Problem Set 7 [MATH-221-01]",
      start: { at: instant("2026-11-07T05:59:00Z"), timeZone: chicago },
      end: { at: instant("2026-11-07T05:59:00Z"), timeZone: chicago },
    };
    expect(canvasItemToDraft(item, zone("America/New_York"))).toEqual({
      kind: "task",
      draft: {
        externalId: "event-assignment-90001",
        title: "Problem Set 7 [MATH-221-01]",
        due: { kind: "instant", at: "2026-11-07T05:59:00Z" },
      },
    });
  });

  it("date-only assignment becomes a date task in the viewer zone", () => {
    const item: CanvasIcalItem = {
      ...base,
      uid: "event-assignment-90002",
      summary: "Reading response [HIST-105-02]",
      start: { date: date("2026-11-10") },
    };
    expect(canvasItemToDraft(item, chicago)).toEqual({
      kind: "task",
      draft: {
        externalId: "event-assignment-90002",
        title: "Reading response [HIST-105-02]",
        due: { kind: "date", date: "2026-11-10", timeZone: "America/Chicago" },
      },
    });
  });

  it("course event becomes an event and keeps its [CODE] suffix", () => {
    const item: CanvasIcalItem = {
      uid: "event-calendar-event-70001",
      summary: "Midterm review session [CHEM-110-01]",
      description: "Bring questions",
      url: "https://canvas.test/calendar?event_id=70001",
      start: { at: instant("2026-11-04T15:00:00Z"), timeZone: chicago },
      end: { at: instant("2026-11-04T16:15:00Z"), timeZone: chicago },
    };
    expect(canvasItemToDraft(item, chicago)).toEqual({
      kind: "event",
      draft: {
        externalId: "event-calendar-event-70001",
        icalUid: "event-calendar-event-70001",
        etag: null,
        timing: {
          kind: "timed",
          start: "2026-11-04T15:00:00Z",
          end: "2026-11-04T16:15:00Z",
          timeZone: "America/Chicago",
        },
        title: "Midterm review session [CHEM-110-01]",
        notes: "Bring questions",
        location: null,
        busy: true,
        cancelled: false,
      },
    });
  });

  it("gives events without a usable end a valid length", () => {
    const allDay = canvasItemToDraft(
      {
        ...base,
        uid: "event-calendar-event-1",
        summary: "Reading day",
        start: { date: date("2026-12-31") },
      },
      chicago,
    );
    expect(allDay.kind === "event" && allDay.draft.timing).toEqual({
      kind: "all_day",
      startDate: "2026-12-31",
      endDate: "2027-01-01",
    });
    const at = instant("2026-11-04T15:00:00Z");
    const timed = canvasItemToDraft(
      {
        ...base,
        uid: "event-calendar-event-2",
        summary: "Quiz",
        start: { at, timeZone: chicago },
        end: { at, timeZone: chicago },
      },
      chicago,
    );
    expect(timed.kind === "event" && timed.draft.timing).toEqual({
      kind: "timed",
      start: at,
      end: "2026-11-04T16:00:00.000Z",
      timeZone: "America/Chicago",
    });
  });
});
