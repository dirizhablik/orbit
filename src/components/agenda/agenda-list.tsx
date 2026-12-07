import Link from "next/link";
import { CalendarDays } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import type { AgendaDay as Day } from "@/modules/events/domain";
import type { LifeAreaId, TimeZoneId } from "@/modules/shared/domain";
import { AgendaDay, type TimeFormat } from "./agenda-day";

/** "Mon, Dec 7". A LocalDate parses as UTC midnight, so format it in UTC to keep the same day. */
const dayHeading = (date: string) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(Date.parse(date));

/**
 * The read-only agenda: one day (Today) as a single list, several days (Week) grouped under
 * day headings. Without any connection it points to Settings instead.
 */
export function AgendaList({
  connected,
  days,
  areas,
  timeFormat,
  zone,
}: {
  connected: boolean;
  days: readonly Day[];
  areas: readonly { id: LifeAreaId; color: string }[];
  timeFormat: TimeFormat;
  zone: TimeZoneId;
}) {
  if (!connected) {
    return (
      <EmptyState
        icon={CalendarDays}
        title={
          <>
            Connect your calendar in{" "}
            <Link href="/settings/connections" className="underline underline-offset-2">
              Settings
            </Link>{" "}
            to see your day here.
          </>
        }
      />
    );
  }

  const areaColors = new Map(areas.map((area) => [area.id as string, area.color]));
  const day = (items: Day["items"], emptyText: string) => (
    <AgendaDay
      items={items}
      areaColors={areaColors}
      timeFormat={timeFormat}
      zone={zone}
      emptyText={emptyText}
    />
  );

  if (days.length === 1) {
    return (
      <div className="rounded-[10px] border bg-card px-2">
        {day(days[0]!.items, "Nothing on today.")}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-5">
      {days.map(({ date, items }) => (
        <section key={date} aria-labelledby={`day-${date}`}>
          <h2 id={`day-${date}`} className="mb-1.5 text-sm font-semibold">
            {dayHeading(date)}
          </h2>
          <div className="rounded-[10px] border bg-card px-2">{day(items, "Nothing planned.")}</div>
        </section>
      ))}
    </div>
  );
}
