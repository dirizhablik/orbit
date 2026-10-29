import {
  InstantSchema,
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
    commitmentId: null,
    parentTaskId: null,
    completedAt: null,
    ...overrides,
  };
}
