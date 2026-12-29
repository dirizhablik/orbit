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
 * keeps a skip, "Ate it" clears only a skip (eaten at the time the student gave it), and "Back to
 * Orbit's time" keeps only a skip.
 */
export function overrideAfter(previous: Row | null, change: MealChange): Row | null {
  const moved = previous?.movedMinute ?? null;
  const row =
    change.action === "skip"
      ? { skipped: true, movedMinute: moved }
      : change.action === "move"
        ? { skipped: previous?.skipped ?? false, movedMinute: change.minute }
        : change.action === "eat"
          ? { skipped: false, movedMinute: moved }
          : { skipped: previous?.skipped ?? false, movedMinute: null };
  return row && (row.skipped || row.movedMinute !== null) ? row : null;
}

/**
 * The student's own night: wall minutes 0-1439 on a 15-minute step. `bed` under 720 is after
 * midnight, as in the routine; `wake` is its first occurrence after `bed`.
 */
export type SleepOverride = { night: LocalDate; bed: number; wake: number };
