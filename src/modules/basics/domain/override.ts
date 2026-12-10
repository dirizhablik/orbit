import type { LocalDate } from "@/modules/shared/domain";
import type { MealName } from "./routine";

/** The student's change to one meal on one local date: skipped, or dragged to a wall-clock minute. */
export type BasicOverride = {
  date: LocalDate;
  meal: MealName;
  skipped: boolean;
  movedMinute: number | null;
};
