"use client";

import { minuteOfDay } from "@/modules/events/domain";
import { InstantSchema, type LocalDate, type TimeZoneId } from "@/modules/shared/domain";
import { useEditor } from "@/components/editor/editor-provider";
import { navButtonClass } from "./day-nav";
import { useNow } from "./use-now";

const NINE = 9 * 60;

/** Creates an event without a mouse: today at the next half hour, any other day at 9:00. */
export function NewEventButton({
  date,
  today,
  zone,
}: {
  date: LocalDate;
  today: LocalDate;
  zone: TimeZoneId;
}) {
  const { createAt } = useEditor();
  const now = useNow();
  const minute = () =>
    date === today
      ? Math.floor(minuteOfDay(InstantSchema.parse(new Date(now).toISOString()), date, zone) / 30) *
          30 +
        30
      : NINE;
  return (
    <button
      type="button"
      onClick={(e) => createAt(date, minute(), e.currentTarget)}
      className={navButtonClass}
    >
      New event
    </button>
  );
}
