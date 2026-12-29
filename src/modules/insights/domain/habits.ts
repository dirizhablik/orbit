import {
  expectedGapDays,
  weekTarget,
  type Habit,
  type HabitCheckoff,
} from "@/modules/habits/domain/habit";
import { areaIdsOf } from "@/modules/events/domain";
import { localDateAt, type LocalDate, type TimeZoneId } from "@/modules/shared/domain";
import { daysBetween, type Span, type Week } from "./time";

export function habitMatches(habit: Habit, span: Span): boolean {
  if (habit.counting === "checkoff") return false;
  if (!areaIdsOf(span).includes(habit.lifeAreaId)) return false;
  return habit.keyword === null || span.title.toLowerCase().includes(habit.keyword.toLowerCase());
}

/** Matching spans, one per event: a span split across midnight counts on its first day. */
function matchingEvents(habit: Habit, spans: readonly Span[]): Map<string, Span> {
  const byKey = new Map<string, Span>();
  for (const s of spans) {
    if (!habitMatches(habit, s)) continue;
    const seen = byKey.get(s.key);
    if (!seen || s.date < seen.date) byKey.set(s.key, s);
  }
  return byKey;
}

/** Sorted dates, one per occurrence. */
export function habitOccurrences(
  habit: Habit,
  spans: readonly Span[],
  checkoffs: readonly HabitCheckoff[],
): LocalDate[] {
  const eventDates = [...matchingEvents(habit, spans).values()].map((s) => s.date);
  const checkDates =
    habit.counting === "events"
      ? []
      : [...new Set(checkoffs.filter((c) => c.habitId === habit.id).map((c) => c.date))];
  const eventDays = new Set(eventDates);
  const fromChecks = checkDates.filter((d) => !eventDays.has(d));
  const all =
    habit.cadence.kind === "per_week"
      ? [...eventDates, ...fromChecks]
      : [...new Set([...eventDates, ...fromChecks])];
  return all.sort();
}

/** One per week: true once the target is met; an unmet past week is false, the current (last) one null. */
export function habitSquares(
  habit: Habit,
  occurrences: readonly LocalDate[],
  weeks: readonly Week[],
): Array<boolean | null> {
  const target = weekTarget(habit.cadence);
  return weeks.map((w, i) => {
    const met = occurrences.filter((d) => d >= w.start && d < w.end).length >= target;
    return met ? true : i === weeks.length - 1 ? null : false;
  });
}

export function habitStreak(squares: readonly (boolean | null)[]): number {
  const current = squares.at(-1) === true ? 1 : 0;
  let run = 0;
  for (let i = squares.length - 2; i >= 0 && squares[i] === true; i--) run++;
  return run + current;
}

export function habitSlipping(
  habit: Habit,
  occurrences: readonly LocalDate[],
  upcoming: readonly Span[],
  today: LocalDate,
  windowStart: LocalDate,
  zone: TimeZoneId,
): { days: number; never: boolean } | null {
  if (upcoming.some((s) => habitMatches(habit, s))) return null;
  const created = localDateAt(Date.parse(habit.createdAt), zone) as LocalDate;
  const last = occurrences.at(-1) ?? (created > windowStart ? created : windowStart);
  const days = daysBetween(last, today);
  return days > Math.ceil(2 * expectedGapDays(habit.cadence))
    ? { days, never: occurrences.length === 0 }
    : null;
}

/** Median minutes of matching events, rounded to 15; 60 when there are none. */
export function typicalMinutes(habit: Habit, spans: readonly Span[]): number {
  const minutes = new Map<string, number>();
  for (const s of spans) {
    if (!habitMatches(habit, s)) continue;
    minutes.set(
      s.key,
      (minutes.get(s.key) ?? 0) + (Date.parse(s.end) - Date.parse(s.start)) / 60_000,
    );
  }
  if (minutes.size === 0) return 60;
  const sorted = [...minutes.values()].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const median = sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
  return Math.max(15, Math.round(median / 15) * 15);
}
