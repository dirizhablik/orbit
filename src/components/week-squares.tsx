import { cn } from "@/lib/utils";

/**
 * One square per week, oldest first; the last is this week, dashed until its target is met.
 * `label` gets the full weeks met, how many full weeks there are, and whether this week is met.
 */
export function WeekSquares({
  squares,
  color,
  label,
}: {
  squares: ReadonlyArray<boolean | null>;
  color: string;
  label: (met: number, weeks: number, thisWeek: boolean) => string;
}) {
  const full = squares.slice(0, -1);
  return (
    <span
      role="img"
      aria-label={label(
        full.filter((s) => s === true).length,
        full.length,
        squares.at(-1) === true,
      )}
      className="flex gap-1"
    >
      {squares.map((met, i) => (
        <i
          key={i}
          className={cn(
            "size-3.5 rounded-[3px]",
            met === null ? "border border-dashed border-faint" : !met && "bg-border",
          )}
          style={met ? { background: color } : undefined}
        />
      ))}
    </span>
  );
}
