"use client";

import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";
import { countsTowardDay, type CalendarDay } from "@/modules/events/domain";
import type { LifeAreaId } from "@/modules/shared/domain";
import { useEditor } from "@/components/editor/editor-provider";
import { itemColor } from "./color";

/** Per day: all-day events as tinted chips, then "Due: …" or "Missed: …" (red). */
export function WeekTopRow({
  days,
  areaColors,
  off,
}: {
  days: readonly CalendarDay[];
  areaColors: ReadonlyMap<string, string>;
  off: ReadonlySet<LifeAreaId>;
}) {
  const { select } = useEditor();
  const chip = "truncate rounded px-1.5 py-0.5 text-left text-xs";
  return (
    <div className="grid grid-cols-[52px_repeat(7,minmax(0,1fr))] border-y">
      <span className="pt-2 pl-2.5 text-[11px] text-muted-foreground">All day</span>
      {days.map((day) => (
        <div key={day.date} className="flex min-h-8 min-w-0 flex-col gap-[3px] border-l p-[5px]">
          {day.allDay.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={(event) => select(item, event.currentTarget)}
              style={
                {
                  "--c": itemColor(item, areaColors),
                } as CSSProperties
              }
              data-counts={countsTowardDay(item, off) ? undefined : "false"}
              className={cn(
                chip,
                "font-medium event-tint",
                !countsTowardDay(item, off) && "opacity-60",
              )}
            >
              {item.title}
            </button>
          ))}
          {day.due.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={(event) => select(item, event.currentTarget)}
              className={cn(
                chip,
                "bg-background",
                item.overdue && "font-semibold text-destructive",
              )}
            >
              {item.overdue ? "Missed" : "Due"}: {item.title}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}
