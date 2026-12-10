import { NO_AREA_COLOR } from "@/components/calendar/color";
import type { Bucket, MeSummary } from "@/modules/insights/domain";

const BUCKETS: ReadonlyArray<[Bucket, string]> = [
  ["morning", "Morning"],
  ["afternoon", "Afternoon"],
  ["evening", "Evening"],
  ["night", "Night"],
];

/** Rows × the four parts of the day; a cell's shade is its share of the row. */
export function TimeHeatmap({ rows }: { rows: MeSummary["heat"] }) {
  const shares = rows.map((r) => {
    const total = BUCKETS.reduce((n, [b]) => n + r.buckets[b], 0);
    return BUCKETS.map(([b]) => r.buckets[b] / total);
  });
  return (
    <>
      <table className="sr-only">
        <thead>
          <tr>
            <th scope="col">Row</th>
            {BUCKETS.map(([b, label]) => (
              <th key={b} scope="col">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.areaId ?? "tasks"}>
              <th scope="row">{r.label}</th>
              {shares[i]!.map((s, j) => (
                <td key={j}>{`${Math.round(s * 100)}%`}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div
        aria-hidden="true"
        className="grid grid-cols-[110px_repeat(4,minmax(0,1fr))] items-center gap-1 text-sm"
      >
        <span />
        {BUCKETS.map(([b, label]) => (
          <span key={b} className="pb-1 text-center text-[12.5px] text-muted-foreground">
            {label}
          </span>
        ))}
        {rows.map((r, i) => {
          const key = r.areaId ?? "tasks";
          return [
            <span key={key} className="truncate pr-2">
              {r.label}
            </span>,
            // bg-muted, not the page's bg-background, so an empty (0%) cell still shows.
            ...shares[i]!.map((s, j) => (
              <span
                key={`${key}-${j}`}
                data-share={Math.round(s * 100)}
                className="h-7 overflow-hidden rounded bg-muted"
              >
                <i
                  className="block size-full"
                  style={{ background: r.color ?? NO_AREA_COLOR, opacity: s }}
                />
              </span>
            )),
          ];
        })}
      </div>
    </>
  );
}
