import { describe, expect, it } from "vitest";
import {
  CalendarConnectionSchema,
  CalendarConnectionViewSchema,
  GOOGLE_CALENDAR_V1_SCOPES,
} from "@/modules/integrations/domain";
import { DEFAULT_LIFE_AREAS, LifeAreaSchema } from "@/modules/life-areas/domain";
import { PlanningPreferenceSchema } from "@/modules/planning/domain";
import { RoutineCadenceSchema } from "@/modules/routines/domain";
import { ResourceSchema } from "@/modules/commitments/domain";
import { goalProgress } from "@/modules/goals/domain";

describe("life areas", () => {
  it("offers unique defaults that each form a valid LifeArea", () => {
    const kinds = DEFAULT_LIFE_AREAS.map((a) => a.kind);
    expect(new Set(kinds).size).toBe(kinds.length);
    DEFAULT_LIFE_AREAS.forEach((area, index) => {
      const lifeArea = {
        ...area,
        id: "7e8f9a0b-1c2d-4e3f-8a4b-5c6d7e8f9a0b",
        ownerId: "8b0a4c3e-2f5b-4f3e-9b1a-1d2c3e4f5a6b",
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
        description: null,
        sortOrder: index,
        archivedAt: null,
      };
      expect(LifeAreaSchema.safeParse(lifeArea).success, area.name).toBe(true);
    });
  });
});

describe("routines", () => {
  it("rejects flexible cadences whose minimum exceeds the maximum", () => {
    const cadence = {
      kind: "flexible",
      period: "week",
      minTimes: 4,
      maxTimes: 2,
      preferredWeekdays: [],
    };
    expect(RoutineCadenceSchema.safeParse(cadence).success).toBe(false);
    expect(RoutineCadenceSchema.safeParse({ ...cadence, minTimes: 2, maxTimes: 4 }).success).toBe(
      true,
    );
  });
});

describe("weekday sets", () => {
  it("rejects duplicate weekdays", () => {
    const fixed = { kind: "fixed", weekdays: [1, 1], startTime: "07:00", timeZone: "UTC" };
    expect(RoutineCadenceSchema.safeParse(fixed).success).toBe(false);
    expect(RoutineCadenceSchema.safeParse({ ...fixed, weekdays: [1, 3] }).success).toBe(true);
  });
});

describe("goals", () => {
  it("reports capped progress, or null for unmeasured goals", () => {
    expect(goalProgress({ measure: null })).toBeNull();
    expect(goalProgress({ measure: { unit: "km", target: 10, current: 4 } })).toBe(0.4);
    expect(goalProgress({ measure: { unit: "km", target: 10, current: 14 } })).toBe(1);
  });
});

describe("planning preferences", () => {
  it("rejects a minimum session longer than the maximum", () => {
    const result = PlanningPreferenceSchema.safeParse({
      ownerId: "8b0a4c3e-2f5b-4f3e-9b1a-1d2c3e4f5a6b",
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
      timeZone: "Europe/Berlin",
      workingWindows: [],
      bufferMinutes: 10,
      minSessionMinutes: 90,
      maxSessionMinutes: 45,
      maxPlannedMinutesPerDay: 360,
      lifeAreaWeights: {},
    });
    expect(result.success).toBe(false);
  });
});

describe("security-relevant schema properties", () => {
  it("never carries OAuth tokens on a calendar connection", () => {
    const keys = Object.keys(CalendarConnectionSchema.shape);
    expect(keys.some((key) => /token|secret/i.test(key))).toBe(false);
  });

  it("keeps the sync cursor out of the client-facing connection shape", () => {
    expect(Object.keys(CalendarConnectionViewSchema.shape)).not.toContain("syncCursor");
  });

  it("rejects a connection recording a scope outside the read-only V1 set", () => {
    const shape = CalendarConnectionSchema.shape.grantedScopes;
    expect(shape.safeParse([...GOOGLE_CALENDAR_V1_SCOPES]).success).toBe(true);
    expect(shape.safeParse(["https://www.googleapis.com/auth/calendar"]).success).toBe(false);
  });

  it("requests only read-only Google scopes in V1", () => {
    for (const scope of GOOGLE_CALENDAR_V1_SCOPES) expect(scope).toMatch(/\.readonly$/);
  });

  it("rejects non-http(s) resource URLs such as javascript:", () => {
    const base = {
      kind: "url",
      id: "5d6e7f8a-9b0c-4d1e-8f2a-3b4c5d6e7f8a",
      ownerId: "8b0a4c3e-2f5b-4f3e-9b1a-1d2c3e4f5a6b",
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
      commitmentId: null,
      title: "Syllabus",
    };
    expect(ResourceSchema.safeParse({ ...base, url: "https://example.edu/syllabus" }).success).toBe(
      true,
    );
    expect(ResourceSchema.safeParse({ ...base, url: "javascript:alert(1)" }).success).toBe(false);
    expect(ResourceSchema.safeParse({ ...base, url: "data:text/html,hi" }).success).toBe(false);
  });
});
