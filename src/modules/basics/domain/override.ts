import type { LocalDate } from "@/modules/shared/domain";
import type { MealName } from "./routine";

/** The student's change to one meal on one local date: skipped, or dragged to a wall-clock minute. */
export type BasicOverride = {
  date: LocalDate;
  meal: MealName;
  skipped: boolean;
  movedMinute: number | null;
};

/** A change from the meal card or a drag. */
export type MealChange = { action: "skip" | "eat" | "reset" } | { action: "move"; minute: number };

type Row = Pick<BasicOverride, "skipped" | "movedMinute">;

/**
 * The override after `change`; null when nothing is left to store. Skip keeps a moved minute, move
 * keeps a skip, "Ate it" clears the row, and "Back to Orbit's time" keeps only a skip.
 */
export function overrideAfter(previous: Row | null, change: MealChange): Row | null {
  const row =
    change.action === "skip"
      ? { skipped: true, movedMinute: previous?.movedMinute ?? null }
      : change.action === "move"
        ? { skipped: previous?.skipped ?? false, movedMinute: change.minute }
        : change.action === "reset" && previous?.skipped
          ? { skipped: true, movedMinute: null }
          : null;
  return row && (row.skipped || row.movedMinute !== null) ? row : null;
}
