"use client";

import type { CSSProperties } from "react";
import type { PlacedBlock } from "@/modules/events/domain";
import { cn } from "@/lib/utils";
import { useSelection } from "./calendar-selection";
import { formatClock, type TimeFormat } from "./format";

export const NO_AREA_COLOR = "#8a8f99";
const SHORT_MINUTES = 45;
/** Week blocks shorter than this (in px) put the time beside the title, on one line. */
const TWO_LINE_PX = 44;

/** A Classic tinted block: area color at low alpha with a 3px left border, placed by minutes. */
export function EventBlock({
  block,
  start,
  pxPerMinute,
  color,
  areaName,
  timeFormat,
  zone,
  compact = false,
}: {
  block: PlacedBlock;
  start: number;
  pxPerMinute: number;
  color: string | null;
  areaName: string | null;
  timeFormat: TimeFormat;
  zone: string;
  /** Week columns: smaller type, time above the title. */
  compact?: boolean;
}) {
  const { select } = useSelection();
  const { item } = block;
  const timing = item.timing;
  const times =
    timing.kind === "timed"
      ? `${formatClock(timing.start, zone, timeFormat)} to ${formatClock(timing.end, zone, timeFormat)}`
      : "";
  const minutes = block.endMinute - block.startMinute;
  const short = compact ? minutes * pxPerMinute < TWO_LINE_PX : minutes < SHORT_MINUTES;
  const startTime = times.split(" to ")[0];
  const style = {
    "--c": color ?? NO_AREA_COLOR,
    top: `${(block.startMinute - start) * pxPerMinute}px`,
    height: `${Math.max(14, (block.endMinute - block.startMinute) * pxPerMinute - 2)}px`,
    left: `${block.left * 100}%`,
    width: `${block.width * 100}%`,
  } as CSSProperties;

  return (
    <button
      type="button"
      data-event-block=""
      aria-label={[item.title, times, areaName].filter(Boolean).join(", ")}
      onClick={(event) => select(item, event.currentTarget)}
      style={style}
      className={cn(
        "absolute z-[1] flex overflow-hidden rounded-md border-l-[3px] border-[var(--c)] bg-[color-mix(in_srgb,var(--c)_11%,var(--card))] text-left leading-[1.3] hover:brightness-[.98] focus-visible:z-[2]",
        compact ? "flex-col px-2 py-1 text-[12.5px]" : "gap-2.5 px-2.5 py-1.5 text-sm",
        short && "items-center py-0",
        // A block drawn over another gets a card-colored outline so their edges stay apart.
        block.left > 0 && "ring-1 ring-card",
      )}
    >
      {compact && short ? (
        <span className="w-full truncate">
          <span className="text-[11.5px] text-muted-foreground">{startTime}</span>{" "}
          <span className="font-medium">{item.title}</span>
        </span>
      ) : compact ? (
        <>
          <span className="text-[11.5px] text-muted-foreground">{startTime}</span>
          <span className="truncate font-medium">{item.title}</span>
        </>
      ) : (
        <span className={cn("min-w-0", short && "truncate")}>
          <span className={cn("font-medium", short ? "mr-2 inline" : "block")}>{item.title}</span>
          <span className="text-[12.5px] text-muted-foreground">{times}</span>
        </span>
      )}
    </button>
  );
}
