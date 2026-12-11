import { addDays } from "@/modules/events/domain";
import type { LocalDate } from "@/modules/shared/domain";
import type { BasicOverride } from "./override";
import { MEAL_WINDOWS, type MealName, type Routine } from "./routine";

export type RoutineSuggestion = { id: string; meal: MealName; minute: number };

const DAYS = 6; // the days with the meal that count
const LOOKBACK = 14; // how far back to look for them; skipped days don't count
const MIN_MOVES = 4;
const MAX_SPREAD = 30;
const MIN_SHIFT = 30;

/**
 * Meals the student keeps moving to about the same time: of the last 6 days before `today` that
 * have the meal (a skipped day doesn't), at least 4 are moves within 30 minutes of each other and
 * their mean, rounded to 15, is 30 minutes or more from the usual time. Today is left out, since
 * it isn't over. A hidden id ("Not now") stays quiet until the mean moves 30 minutes or more from it.
 */
export function suggestRoutine(input: {
  routine: Routine;
  overrides: readonly BasicOverride[];
  hidden: ReadonlySet<string>;
  today: LocalDate;
}): RoutineSuggestion[] {
  const { routine, overrides, hidden, today } = input;
  const out: RoutineSuggestion[] = [];
  for (const meal of Object.keys(MEAL_WINDOWS) as MealName[]) {
    const days: (number | null)[] = []; // a moved minute, or null for a day left as planned
    for (let back = 1; back <= LOOKBACK && days.length < DAYS; back++) {
      const date = addDays(today, -back);
      const row = overrides.find((o) => o.date === date && o.meal === meal);
      if (!row?.skipped) days.push(row?.movedMinute ?? null);
    }
    const moves = days.filter((m): m is number => m !== null);
    if (moves.length < MIN_MOVES || Math.max(...moves) - Math.min(...moves) > MAX_SPREAD) continue;
    const mean = moves.reduce((a, b) => a + b, 0) / moves.length;
    const minute = Math.round(mean / 15) * 15;
    const id = `routine:${meal}:${minute}`;
    // "Not now" holds until the pattern shifts 30 minutes or more from the hidden minute.
    const quiet = [...hidden].some((h) => {
      const [kind, name, m] = h.split(":");
      return kind === "routine" && name === meal && Math.abs(Number(m) - minute) < MIN_SHIFT;
    });
    if (Math.abs(minute - routine.meals[meal]) >= MIN_SHIFT && !quiet) {
      out.push({ id, meal, minute });
    }
  }
  return out;
}
