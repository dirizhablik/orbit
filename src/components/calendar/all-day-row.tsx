"use client";

import type { CSSProperties } from "react";
import type { CalendarItem } from "@/modules/events/domain";
import { useEditor } from "@/components/editor/editor-provider";
import { itemColor } from "./color";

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
  const { select } = useEditor();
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
            style={{ "--c": itemColor(item, areaColors) } as CSSProperties}
            className="max-w-full truncate rounded-md px-2.5 py-1 text-left text-sm font-medium event-tint hover:brightness-[.98]"
          >
            {item.title}
          </button>
        );
      })}
    </section>
  );
}
