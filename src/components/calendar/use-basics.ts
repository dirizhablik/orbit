"use client";

import { useMemo } from "react";
import { basicsOfDay, type Basic, type BasicsContext } from "@/modules/basics/domain";
import { addDays, minuteOfDay, type CalendarDay } from "@/modules/events/domain";
import {
  localMidnightInstant,
  type Instant,
  type LocalDate,
  type TimeZoneId,
} from "@/modules/shared/domain";
import { useEditor } from "@/components/editor/editor-provider";
import { withMealSaves, withSleepSaves } from "@/components/editor/pending";

const NONE: Basic[] = [];

/**
 * The day's meals, walks, sleep and wind-down, planned in the browser from `day` and its neighbours
 * (already with the editor's pending saves; the nights need them) and the server's overrides with
 * unsaved meal and sleep changes over them. No context, none.
 */
export function useBasics(
  day: CalendarDay,
  ctx: BasicsContext | undefined,
  zone: TimeZoneId,
  now: Instant,
  around: { prev?: CalendarDay; next?: CalendarDay } = {},
): Basic[] {
  const { mealSaves, sleepSaves } = useEditor();
  const { prev, next } = around;
  return useMemo(
    () =>
      ctx
        ? basicsOfDay(
            day,
            {
              ...ctx,
              overrides: withMealSaves(ctx.overrides, mealSaves),
              sleepOverrides: withSleepSaves(ctx.sleepOverrides, sleepSaves),
            },
            zone,
            now,
            { prev, next },
          )
        : NONE,
    [day, prev, next, ctx, mealSaves, sleepSaves, zone, now],
  );
}

/**
 * `useBasics` for each of `days` (Week's columns, and the day either side for their nights); same
 * memo rules, one per day, in `days` order.
 */
export function useWeekBasics(
  days: readonly CalendarDay[],
  ctx: BasicsContext | undefined,
  zone: TimeZoneId,
  now: Instant,
): Basic[][] {
  const { mealSaves, sleepSaves } = useEditor();
  return useMemo(() => {
    if (!ctx) return days.map(() => NONE);
    const withSaves = {
      ...ctx,
      overrides: withMealSaves(ctx.overrides, mealSaves),
      sleepOverrides: withSleepSaves(ctx.sleepOverrides, sleepSaves),
    };
    const byDate = new Map(days.map((d) => [d.date, d]));
    return days.map((day) =>
      basicsOfDay(day, withSaves, zone, now, {
        prev: byDate.get(addDays(day.date, -1)),
        next: byDate.get(addDays(day.date, 1)),
      }),
    );
  }, [days, ctx, mealSaves, sleepSaves, zone, now]);
}

/**
 * The hour (floor) the timeline must start by for `date`'s basics: the earliest meal, and an hour
 * before waking when the date starts asleep. 1440 when neither applies. Other sleep doesn't count:
 * it would pull the timeline to 00:00 (a night shift's morning is awake).
 */
export function basicsStart(basics: readonly Basic[], date: LocalDate, zone: TimeZoneId): number {
  const midnight = Date.parse(localMidnightInstant(date, zone));
  const minutes = basics.flatMap((b) => {
    if (b.kind === "meal" && "start" in b) return [minuteOfDay(b.start, date, zone)];
    if (b.kind === "sleep" && Date.parse(b.start) <= midnight && Date.parse(b.end) > midnight)
      return [Math.max(0, minuteOfDay(b.end, date, zone) - 60)];
    return [];
  });
  return Math.floor(Math.min(1440, ...minutes) / 60) * 60;
}
