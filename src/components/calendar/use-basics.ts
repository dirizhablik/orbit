"use client";

import { useMemo } from "react";
import { basicsOfDay, type Basic, type BasicsContext } from "@/modules/basics/domain";
import type { CalendarDay } from "@/modules/events/domain";
import type { Instant, TimeZoneId } from "@/modules/shared/domain";
import { useEditor } from "@/components/editor/editor-provider";
import { withMealSaves } from "@/components/editor/pending";

const NONE: Basic[] = [];

/**
 * The day's meals, walks and wind-down, planned in the browser from `day` (already with the editor's
 * pending saves) and the server's overrides with unsaved meal changes over them. No context, none.
 */
export function useBasics(
  day: CalendarDay,
  ctx: BasicsContext | undefined,
  zone: TimeZoneId,
  now: Instant,
): Basic[] {
  const { mealSaves } = useEditor();
  return useMemo(
    () =>
      ctx
        ? basicsOfDay(
            day,
            { ...ctx, overrides: withMealSaves(ctx.overrides, mealSaves) },
            zone,
            now,
          )
        : NONE,
    [day, ctx, mealSaves, zone, now],
  );
}
