import { describe, expect, it } from "vitest";
import { CalendarEventSchema, isExternalEvent } from "@/modules/events/domain";
import { UserProfileSchema } from "@/modules/profile/domain";
import { RoutineSchema } from "@/modules/routines/domain";
import { ALICE } from "../fixtures";

const owned = {
  ownerId: ALICE,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
};

describe("user profile", () => {
  it("applies preference defaults and canonicalizes the zone", () => {
    const profile = UserProfileSchema.parse({
      id: ALICE,
      displayName: "Alex",
      timeZone: "europe/london",
      preferences: {},
      onboardingStatus: "not_started",
      createdAt: owned.createdAt,
      updatedAt: owned.updatedAt,
    });
    expect(profile.timeZone).toBe("Europe/London");
    expect(profile.preferences).toEqual({
      weekStartsOn: "monday",
      timeFormat: "12h",
    });
  });
});

describe("routines", () => {
  it("requires a positive duration", () => {
    const routine = {
      id: "9a0b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d",
      ...owned,
      lifeAreaId: null,
      goalId: null,
      title: "Run",
      notes: null,
      durationMinutes: 30,
      cadence: { kind: "fixed", weekdays: [1, 3], startTime: "07:00", timeZone: "America/Chicago" },
      optional: false,
      active: true,
    };
    expect(RoutineSchema.safeParse(routine).success).toBe(true);
    expect(RoutineSchema.safeParse({ ...routine, durationMinutes: 0 }).success).toBe(false);
  });
});

describe("events", () => {
  it("identifies external events by source", () => {
    const event = CalendarEventSchema.parse({
      id: "4d5e6f7a-8b9c-4d0e-9f1a-2b3c4d5e6f7a",
      ...owned,
      title: "Lecture",
      description: null,
      location: null,
      timing: {
        kind: "timed",
        start: "2026-01-12T15:00:00Z",
        end: "2026-01-12T16:15:00Z",
        timeZone: "America/New_York",
      },
      recurrence: { lines: ["RRULE:FREQ=WEEKLY;BYDAY=MO,WE"] },
      recurringEventId: null,
      availability: "busy",
      status: "confirmed",
      source: {
        provider: "google",
        connectionId: "5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a8b",
        externalCalendarId: "primary",
        externalEventId: "abc123",
        etag: '"3181161784712000"',
      },
      lifeAreaId: null,
    });
    expect(isExternalEvent(event)).toBe(true);
    expect(isExternalEvent({ source: { provider: "orbit" } })).toBe(false);
  });
});
