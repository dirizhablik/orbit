"use client";

import type { CSSProperties } from "react";
import type { PlacedBlock } from "@/modules/events/domain";
import { cn } from "@/lib/utils";
import { useSelection } from "./calendar-selection";
import { formatClock, type TimeFormat } from "./format";
const SHORT_MINUTES = 45;
/** Week blocks shorter than this (in px) put the time beside the title, on one line. */
const TWO_LINE_PX = 44;
/** The start time, in a muted shade of the block's color. */
const TIME = "text-[color-mix(in_srgb,var(--c)_60%,#333)]";

/** A Classic tinted block (`event-tint`): its color at 22% with a 3px left edge, placed by minutes. */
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
  color: string;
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
  // Blocks sharing the column with others get 2px off their width, so neighbours never touch.
  const overlapping = block.left > 0 || block.width < 1;
  const style = {
    "--c": color,
    top: `${(block.startMinute - start) * pxPerMinute}px`,
    height: `${Math.max(14, (block.endMinute - block.startMinute) * pxPerMinute - 2)}px`,
    left: `${block.left * 100}%`,
    width: overlapping ? `calc(${block.width * 100}% - 2px)` : "100%",
  } as CSSProperties;
  // Stop the title before a block drawn over it (titleRoom < 1), so no text hides underneath.
  const room = block.titleRoom < 1 ? { maxWidth: `${block.titleRoom * 100}%` } : undefined;

  return (
    <button
      type="button"
      data-event-block=""
      aria-label={[item.title, times, areaName].filter(Boolean).join(", ")}
      onClick={(event) => select(item, event.currentTarget)}
      style={style}
      className={cn(
        "absolute z-[1] flex overflow-hidden rounded-md text-left leading-[1.3] event-tint hover:brightness-[.98] focus-visible:z-[2]",
        compact ? "flex-col px-2 py-1 text-[12.5px]" : "gap-2.5 px-2.5 py-1.5 text-sm",
        short && "items-center py-0",
        // Overlapping blocks get a card-colored outline so their edges stay apart.
        overlapping && "ring-[1.5px] ring-card",
      )}
    >
      {compact && short ? (
        <span className="w-full truncate" style={room}>
          <span className={cn("text-[11.5px]", TIME)}>{startTime}</span>{" "}
          <span className="font-medium">{item.title}</span>
        </span>
      ) : compact ? (
        <>
          <span className={cn("text-[11.5px]", TIME)}>{startTime}</span>
          <span className="truncate font-medium" style={room}>
            {item.title}
          </span>
        </>
      ) : (
        <span className={cn("min-w-0", short && "truncate")} style={short ? room : undefined}>
          <span
            className={cn("font-medium", short ? "mr-2 inline" : "block")}
            style={short ? undefined : room}
          >
            {item.title}
          </span>
          <span className={cn("text-[12.5px]", TIME)}>{times}</span>
        </span>
      )}
    </button>
  );
}
