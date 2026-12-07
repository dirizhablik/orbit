import type { CalendarSource } from "@/modules/integrations/domain";
import type { LifeArea } from "@/modules/life-areas/domain";
import {
  CalendarConnectionIdSchema,
  CalendarSourceIdSchema,
  InstantSchema,
  LifeAreaIdSchema,
  TaskIdSchema,
  TimeZoneIdSchema,
  UserIdSchema,
  type Instant,
} from "@/modules/shared/domain";
import type { Task } from "@/modules/tasks/domain";

export const ALICE = UserIdSchema.parse("8b0a4c3e-2f5b-4f3e-9b1a-1d2c3e4f5a6b");
export const BOB = UserIdSchema.parse("1f2e3d4c-5b6a-4978-8a9b-0c1d2e3f4a5b");

export const instant = (value: string): Instant => InstantSchema.parse(value);
export const zone = (value: string) => TimeZoneIdSchema.parse(value);

export function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: TaskIdSchema.parse("3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f"),
    ownerId: ALICE,
    createdAt: instant("2026-01-05T09:00:00Z"),
    updatedAt: instant("2026-01-05T09:00:00Z"),
    title: "Draft essay",
    notes: null,
    status: "todo",
    priority: 3,
    deadline: null,
    estimatedMinutes: 120,
    spentMinutes: 0,
    lifeAreaId: null,
    parentTaskId: null,
    completedAt: null,
    ...overrides,
  };
}

export function makeArea(overrides: Partial<LifeArea> = {}): LifeArea {
  return {
    id: LifeAreaIdSchema.parse("5a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c8d"),
    ownerId: ALICE,
    createdAt: instant("2026-01-05T09:00:00Z"),
    updatedAt: instant("2026-01-05T09:00:00Z"),
    name: "School",
    kind: "academics",
    color: "#3563d9",
    description: null,
    weight: 5,
    sortOrder: 0,
    archivedAt: null,
    ...overrides,
  };
}

export function makeSource(overrides: Partial<CalendarSource> = {}): CalendarSource {
  return {
    id: CalendarSourceIdSchema.parse("6b7c8d9e-0f1a-4b2c-9d3e-4f5a6b7c8d9e"),
    ownerId: ALICE,
    connectionId: CalendarConnectionIdSchema.parse("7c8d9e0f-1a2b-4c3d-8e4f-5a6b7c8d9e0f"),
    externalId: "student@example.com",
    name: "Personal",
    color: null,
    timeZone: zone("America/Chicago"),
    included: true,
    defaultLifeAreaId: null,
    syncToken: null,
    etag: null,
    lastSyncedAt: null,
    windowPulledAt: null,
    ...overrides,
  };
}
