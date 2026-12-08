import type { CalendarItem } from "@/modules/events/domain";
import { localDateAt } from "@/modules/shared/domain";
import { formatClock, formatDayTitle, type TimeFormat } from "./format";

function dayAndTime(item: CalendarItem, zone: string, timeFormat: TimeFormat) {
  const t = item.timing;
  if (t.kind === "timed") {
    return {
      day: formatDayTitle(localDateAt(Date.parse(t.start), zone)),
      time: `${formatClock(t.start, zone, timeFormat)} to ${formatClock(t.end, zone, timeFormat)}`,
    };
  }
  if (t.kind === "all_day") return { day: formatDayTitle(t.startDate), time: "All day" };
  return {
    day: formatDayTitle(t.date),
    time: t.at ? `Due ${formatClock(t.at, zone, timeFormat)}` : "Due",
  };
}

/** Where an imported item came from ("Google Calendar · Classes", "Canvas"); null if made in Orbit. */
export function fromText(origin: CalendarItem["origin"]): string | null {
  if (!origin) return null;
  return origin.provider === "google" ? `Google Calendar · ${origin.calendarName}` : "Canvas";
}

/** The read-only panel for any block: the prototype's detail panel with fields as text. */
export function EventPanel({
  item,
  areaName,
  timeFormat,
  zone,
}: {
  item: CalendarItem;
  areaName: string | null;
  timeFormat: TimeFormat;
  zone: string;
}) {
  const { day, time } = dayAndTime(item, zone, timeFormat);
  const from = fromText(item.origin);
  const rows: Array<[string, string | null]> = [
    ["Day", day],
    ["Time", time],
    ["Area", areaName],
    ["Location", item.location],
    ["Notes", item.notes],
    ["From", from],
  ];
  return (
    <div>
      <h2 className="text-[22px] font-semibold tracking-[-0.01em]">{item.title}</h2>
      <dl className="mt-4 grid grid-cols-[90px_1fr] gap-x-3 gap-y-2 text-sm">
        {rows.map(([label, value]) =>
          value ? (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="min-w-0 break-words whitespace-pre-line">{value}</dd>
            </div>
          ) : null,
        )}
      </dl>
    </div>
  );
}
