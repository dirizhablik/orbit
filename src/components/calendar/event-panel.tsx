import type { CalendarItem } from "@/modules/events/domain";
import { localDateAt } from "@/modules/shared/domain";
import { formatClock, formatDayTitle, type TimeFormat } from "./format";

const SOURCE = { google: "Google Calendar", canvas: "Canvas" } as const;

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
  const from = item.source === "google" ? `${SOURCE.google} · ${item.sourceName}` : SOURCE.canvas;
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
      <p className="mt-1 text-[13px] text-muted-foreground">
        Set by {SOURCE[item.source]}. Change it there.
      </p>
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
