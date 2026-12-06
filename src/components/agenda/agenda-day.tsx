import type { AgendaItem } from "@/modules/events/domain";
import type { TimeZoneId } from "@/modules/shared/domain";
import { cn } from "@/lib/utils";

export type TimeFormat = "12h" | "24h";
export type AreaColors = ReadonlyMap<string, string>;

const SOURCE_LABEL = { google: "Google Calendar", canvas: "Canvas" } as const;

function formatTime(at: string, zone: TimeZoneId, timeFormat: TimeFormat): string {
  return (
    new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hour: timeFormat === "24h" ? "2-digit" : "numeric",
      minute: "2-digit",
      hourCycle: timeFormat === "24h" ? "h23" : "h12",
    })
      .format(Date.parse(at))
      // Newer ICU puts a narrow no-break space before AM/PM; keep the plain space.
      .replace(" ", " ")
  );
}

function whenLabel(item: AgendaItem, zone: TimeZoneId, timeFormat: TimeFormat): string {
  if (item.allDay) return "All day";
  if (item.start === null) return "Due";
  const time = formatTime(item.start, zone, timeFormat);
  return item.kind === "due" ? `Due ${time}` : time;
}

/** One day's rows: when, area dot and title, source. Items arrive in buildAgenda's order. */
export function AgendaDay({
  items,
  areaColors,
  timeFormat,
  zone,
  emptyText,
}: {
  items: readonly AgendaItem[];
  areaColors: AreaColors;
  timeFormat: TimeFormat;
  zone: TimeZoneId;
  emptyText: string;
}) {
  if (items.length === 0) {
    return <p className="px-1.5 py-2.5 text-sm text-muted-foreground">{emptyText}</p>;
  }
  return (
    <ul>
      {items.map((item) => {
        const color = item.lifeAreaId ? areaColors.get(item.lifeAreaId) : undefined;
        return (
          <li
            key={item.key}
            className="grid grid-cols-[92px_minmax(0,1fr)_auto] items-center gap-2.5 border-b px-1.5 py-2.5 text-sm last:border-b-0 max-[760px]:grid-cols-[72px_minmax(0,1fr)]"
          >
            <span className="text-muted-foreground tabular-nums">
              {whenLabel(item, zone, timeFormat)}
            </span>
            <span className="flex min-w-0 items-center gap-2.5">
              <span
                aria-hidden="true"
                data-area-dot=""
                className={cn("size-2 flex-none rounded-full", !color && "bg-faint")}
                style={color ? { backgroundColor: color } : undefined}
              />
              <span className="truncate">{item.title}</span>
            </span>
            <span className="text-[13px] text-muted-foreground max-[760px]:col-start-2">
              {SOURCE_LABEL[item.source]}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
