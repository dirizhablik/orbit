import { z } from "zod";
import {
  InstantSchema,
  OwnedEntityFields,
  RoutineIdSchema,
  TaskIdSchema,
  TimeBlockIdSchema,
  TimeZoneIdSchema,
} from "@/modules/shared/domain";

/**
 * An approved, scheduled period of work for a task or routine. Time blocks
 * only ever come from an explicit user action or an approved proposal; the
 * planner never writes them directly.
 */
export const TimeBlockSubjectSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("task"), taskId: TaskIdSchema }),
  z.object({ kind: z.literal("routine"), routineId: RoutineIdSchema }),
]);

export const TimeBlockSchema = z
  .object({
    id: TimeBlockIdSchema,
    ...OwnedEntityFields,
    subject: TimeBlockSubjectSchema,
    start: InstantSchema,
    end: InstantSchema,
    timeZone: TimeZoneIdSchema,
    status: z.enum(["scheduled", "completed", "skipped"]),
  })
  .refine((b) => Date.parse(b.start) < Date.parse(b.end), {
    message: "Time block end must be after start",
    path: ["end"],
  });
export type TimeBlock = z.infer<typeof TimeBlockSchema>;
