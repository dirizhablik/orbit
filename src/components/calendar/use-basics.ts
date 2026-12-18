"use client";

import { useMemo } from "react";
import {
  basicsOfDay,
  type Basic,
  type BasicsContext,
  type SleepBasic,
} from "@/modules/basics/domain";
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
 * The hour (floor) the timeline must start by for `date`'s basics (spec §2, R5): an hour before
 * waking when the date starts asleep, so the night shows; 00:00 when its first minute is awake (a
 * night shift, a bed after midnight); the earliest meal if sooner. 1440 with no basics.
 */
export function basicsStart(basics: readonly Basic[], date: LocalDate, zone: TimeZoneId): number {
  if (basics.length === 0) return 1440;
  const midnight = Date.parse(localMidnightInstant(date, zone));
  const asleep = basics.find(
    (b): b is SleepBasic =>
      b.kind === "sleep" && Date.parse(b.start) <= midnight && Date.parse(b.end) > midnight,
  );
  const wake = asleep ? Math.max(0, minuteOfDay(asleep.end, date, zone) - 60) : 0;
  const meals = basics.flatMap((b) =>
    b.kind === "meal" && "start" in b ? [minuteOfDay(b.start, date, zone)] : [],
  );
  return Math.floor(Math.min(wake, ...meals) / 60) * 60;
}
