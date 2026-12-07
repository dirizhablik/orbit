"use client";

import type { CSSProperties } from "react";
import type { CalendarItem } from "@/modules/events/domain";
import { useSelection } from "./calendar-selection";
import { NO_AREA_COLOR } from "./event-block";

/** All-day events as tinted chips above the timeline; nothing when the day has none. */
export function AllDayRow({
  items,
  areaColors,
  areaNames,
}: {
  items: readonly CalendarItem[];
  areaColors: ReadonlyMap<string, string>;
  areaNames: ReadonlyMap<string, string>;
}) {
  const { select } = useSelection();
  if (items.length === 0) return null;
  return (
    <section aria-label="All day" className="flex flex-wrap items-center gap-1.5">
      <span className="w-14 flex-none text-xs text-muted-foreground">All day</span>
      {items.map((item) => {
        const area = item.lifeAreaId;
        return (
          <button
            key={item.key}
            type="button"
            aria-label={[item.title, "all day", area && areaNames.get(area)]
              .filter(Boolean)
              .join(", ")}
            onClick={(event) => select(item, event.currentTarget)}
            style={{ "--c": (area && areaColors.get(area)) || NO_AREA_COLOR } as CSSProperties}
            className="max-w-full truncate rounded-md border-l-[3px] border-[var(--c)] bg-[color-mix(in_srgb,var(--c)_11%,var(--card))] px-2.5 py-1 text-left text-sm font-medium hover:brightness-[.98]"
          >
            {item.title}
          </button>
        );
      })}
    </section>
  );
}
