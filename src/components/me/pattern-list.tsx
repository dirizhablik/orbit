import type { MeSummary } from "@/modules/insights/domain";

/** What Orbit noticed: a sentence, its evidence (when there is any) and where it came from. */
export function PatternList({
  patterns,
  labelledBy,
}: Pick<MeSummary, "patterns"> & { labelledBy: string }) {
  if (patterns.length === 0) {
    return (
      <p className="px-0.5 py-2.5 text-sm text-muted-foreground">
        Patterns appear after 2 weeks of your calendar.
      </p>
    );
  }
  return (
    <ul aria-labelledby={labelledBy}>
      {patterns.map((p) => (
        <li key={p.id} className="grid gap-1 border-b px-0.5 py-3.5 last:border-b-0">
          <b className="font-medium">{p.text}</b>
          {p.evidence && <span className="text-[13px] text-muted-foreground">{p.evidence}</span>}
          <span className="text-[12.5px] text-muted-foreground">{p.source}</span>
        </li>
      ))}
    </ul>
  );
}
