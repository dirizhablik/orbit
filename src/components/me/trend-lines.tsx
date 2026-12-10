import { hoursText, type MeSummary } from "@/modules/insights/domain";

const W = 120;
const H = 28;

/** One small line per area: weekly hours over the last 8 full weeks, each on its own scale. */
export function TrendLines({ trends }: Pick<MeSummary, "trends">) {
  return (
    <ul>
      {trends.map((t) => {
        const max = Math.max(...t.weekly);
        const step = W / (t.weekly.length - 1);
        const points = t.weekly
          .map((m, i) => `${i * step},${H - 2 - (m / max) * (H - 4)}`)
          .join(" ");
        return (
          <li
            key={t.areaId}
            className="grid grid-cols-[110px_minmax(0,1fr)_54px] items-center gap-3 border-b px-0.5 py-2 text-sm last:border-b-0"
          >
            <span className="sr-only">
              {`${t.name}, last 8 weeks: ${t.weekly.map(hoursText).join(", ")}`}
            </span>
            <span aria-hidden="true" className="flex min-w-0 items-center gap-2.5">
              <span className="size-2 flex-none rounded-full" style={{ background: t.color }} />
              <span className="truncate">{t.name}</span>
            </span>
            <svg
              aria-hidden="true"
              viewBox={`0 0 ${W} ${H}`}
              preserveAspectRatio="none"
              className="h-7 w-full"
            >
              <polyline
                points={points}
                fill="none"
                stroke={t.color}
                strokeWidth={1.75}
                strokeLinejoin="round"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
            <span aria-hidden="true" className="text-right text-muted-foreground tabular-nums">
              {hoursText(t.weekly.at(-1)!)}
              <span className="block text-[11px] leading-tight">last week</span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
