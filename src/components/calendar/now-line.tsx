"use client";

import { OrbitMark } from "@/components/brand/orbit-mark";
import { minuteOfDay } from "@/modules/events/domain";
import {
  InstantSchema,
  localDateAt,
  type LocalDate,
  type TimeZoneId,
} from "@/modules/shared/domain";
import { clockOfMinute, type TimeFormat } from "./format";
import { useNow } from "./use-now";

/** The current time on a day's column, in the profile's zone; nothing on other days. */
export function NowLine({
  start,
  pxPerMinute,
  zone,
  date,
  timeFormat,
  showLabel = true,
}: {
  start: number;
  pxPerMinute: number;
  zone: TimeZoneId;
  date: LocalDate;
  timeFormat: TimeFormat;
  showLabel?: boolean;
}) {
  const now = useNow();
  if (localDateAt(now, zone) !== date) return null;
  const minute = minuteOfDay(InstantSchema.parse(new Date(now).toISOString()), date, zone);
  if (minute < start) return null;
  return (
    <div
      data-testid="now-line"
      aria-hidden="true"
      className="pointer-events-none absolute right-0 left-0 z-[3] border-t-2 border-foreground"
      style={{ top: `${(minute - start) * pxPerMinute}px` }}
    >
      <OrbitMark className="absolute -top-[9px] -left-[9px] size-4 bg-card text-foreground" />
      {showLabel && (
        <span className="absolute -top-[10px] -left-[62px] bg-card px-1 text-xs font-semibold">
          {clockOfMinute(minute, timeFormat)}
        </span>
      )}
    </div>
  );
}
