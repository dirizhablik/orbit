import { NO_AREA_COLOR } from "@/components/calendar/color";
import { hoursText, type MeSummary } from "@/modules/insights/domain";

/** The lead sentence, then a bar per area (hours this week) with a tick at its usual week. */
export function WeekBars({
  lead,
  bars,
  notCounted,
}: Pick<MeSummary, "lead" | "bars" | "notCounted">) {
  const max = Math.max(...bars.flatMap((b) => [b.thisWeek, b.average]));
  const pct = (minutes: number) => `${(minutes / max) * 100}%`;
  return (
    <div className="rounded-[10px] border bg-card px-6 py-[22px] max-[760px]:px-4">
      <p className="max-w-[34ch] text-xl leading-[1.35] font-medium tracking-[-0.01em]">{lead}</p>
      {bars.length > 0 && (
        <ul className="mt-[18px]">
          {bars.map((b) => (
            <li
              key={b.areaId ?? "none"}
              className="grid grid-cols-[110px_minmax(0,1fr)_54px] items-center gap-3 py-1.5 text-sm"
            >
              <span className="sr-only">
                {`${b.name}: ${hoursText(b.thisWeek)} this week, usual ${hoursText(b.average)}`}
              </span>
              <span aria-hidden="true" className="truncate">
                {b.name}
              </span>
              <span aria-hidden="true" className="relative h-2 rounded bg-background">
                <i
                  className="absolute inset-y-0 left-0 rounded"
                  style={{ width: pct(b.thisWeek), background: b.color ?? NO_AREA_COLOR }}
                />
                {b.average > 0 && (
                  <i
                    className="absolute -inset-y-1 w-0.5 -translate-x-1/2 rounded-full bg-foreground/60"
                    style={{ left: pct(b.average) }}
                  />
                )}
              </span>
              <span aria-hidden="true" className="text-right text-muted-foreground tabular-nums">
                {hoursText(b.thisWeek)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {notCounted.length > 0 && (
        <p className="mt-3 text-[13px] text-muted-foreground">
          {`Not counted: ${notCounted.map((n) => `${n.name} ${hoursText(n.minutes)}`).join(", ")}`}
        </p>
      )}
    </div>
  );
}
