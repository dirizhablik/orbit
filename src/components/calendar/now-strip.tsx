"use client";

import { OrbitMark } from "@/components/brand/orbit-mark";
import type { Basic } from "@/modules/basics/domain";
import { nowState, type CalendarDay } from "@/modules/events/domain";
import { cn } from "@/lib/utils";
import { formatClock, formatDuration, type TimeFormat } from "./format";
import { useNow } from "./use-now";

/** The prototype's Now strip: the current block and time left, or free time; then what's next. */
export function NowStrip({
  day,
  zone,
  timeFormat,
  basics = [],
}: {
  day: CalendarDay;
  zone: string;
  timeFormat: TimeFormat;
  basics?: readonly Basic[];
}) {
  const now = useNow();
  const state = nowState(day, now);
  // The next walk to an item that hasn't started (the walk home has nothing to be late for).
  const leave = basics.find(
    (b): b is Extract<Basic, { kind: "walk" }> =>
      b.kind === "walk" && b.before !== null && Date.parse(b.start) > now,
  );
  const clock = (at: string) => formatClock(at, zone, timeFormat);

  return (
    <div className="flex items-center gap-3 rounded-[10px] border bg-card px-3.5 py-2.5 text-sm">
      <OrbitMark className="size-4 flex-none" />
      <span className="text-[12.5px] font-semibold text-muted-foreground">Now</span>
      {state.current ? (
        <>
          <b className="font-semibold">{state.current.title}</b>
          <span>
            {formatDuration(Math.ceil((Date.parse(state.current.end) - now) / 60_000))} left
          </span>
          <span
            aria-hidden="true"
            className="h-1 w-[72px] flex-none overflow-hidden rounded-sm bg-muted"
          >
            <i
              className="block h-full rounded-sm bg-foreground"
              style={{ width: `${Math.round(state.current.progress * 100)}%` }}
            />
          </span>
        </>
      ) : (
        <>
          <b className="font-semibold">Free</b>
          {state.freeUntil && <span>until {clock(state.freeUntil)}</span>}
        </>
      )}
      <span className="min-w-0 flex-1 truncate text-right text-muted-foreground">
        {state.next ? (
          <>
            Then <b className="font-medium text-foreground">{state.next.title}</b> at{" "}
            {clock(state.next.start)}.
          </>
        ) : (
          "Nothing else today."
        )}
        {leave && (
          <span className={cn(leave.tight && "font-semibold text-destructive")}>
            {" "}
            Leave at {clock(leave.start)}.
          </span>
        )}
      </span>
    </div>
  );
}
