"use client";

import { useId } from "react";
import type { CalendarItem } from "@/modules/events/domain";
import { useSelection } from "./calendar-selection";
import { NO_AREA_COLOR } from "./event-block";
import { formatClock, type TimeFormat } from "./format";

const weekday = (date: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short" }).format(Date.parse(date));

/** "Due from Canvas": each item with its area dot and "Overdue" in red, or when it's due. */
export function DueList({
  items,
  areaColors,
  zone,
  timeFormat,
}: {
  items: readonly CalendarItem[];
  areaColors: ReadonlyMap<string, string>;
  zone: string;
  timeFormat: TimeFormat;
}) {
  const { select } = useSelection();
  const headingId = useId();
  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} className="mb-2.5 text-[13px] font-semibold text-muted-foreground">
        Due from Canvas
      </h2>
      {items.length === 0 ? (
        <p className="px-1 py-2.5 text-sm text-muted-foreground">Nothing due.</p>
      ) : (
        <ul>
          {items.map((item) => {
            const t = item.timing;
            if (t.kind !== "due") return null;
            const when = t.at
              ? `${weekday(t.date)} ${formatClock(t.at, zone, timeFormat)}`
              : weekday(t.date);
            return (
              <li key={item.key} className="border-b">
                <button
                  type="button"
                  onClick={(event) => select(item, event.currentTarget)}
                  className="grid w-full grid-cols-[8px_minmax(0,1fr)_auto] items-center gap-2.5 rounded px-1.5 py-2.5 text-left text-sm hover:bg-muted"
                >
                  <span
                    aria-hidden="true"
                    className="size-2 rounded-full"
                    style={{
                      background:
                        (item.lifeAreaId && areaColors.get(item.lifeAreaId)) || NO_AREA_COLOR,
                    }}
                  />
                  <span className="truncate">{item.title}</span>
                  {item.overdue ? (
                    <span className="font-semibold text-destructive">Overdue</span>
                  ) : (
                    <span className="whitespace-nowrap text-muted-foreground tabular-nums">
                      {when}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
