import { NO_AREA_COLOR } from "@/components/calendar/color";
import { WeekSquares } from "@/components/week-squares";
import type { MeSummary } from "@/modules/insights/domain";

/** A row per active habit: 8 full weeks then this week (dashed until met), and the streak. */
export function GoalSquares({ goals }: Pick<MeSummary, "goals">) {
  return (
    <ul>
      {goals.map((g) => {
        const color = g.color ?? NO_AREA_COLOR;
        return (
          <li
            key={g.habit.id}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 border-b px-0.5 py-3 text-sm last:border-b-0"
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <span
                aria-hidden="true"
                className="size-2 flex-none rounded-full"
                style={{ background: color }}
              />
              <span aria-hidden="true" className="truncate">
                {g.habit.title}
              </span>
            </span>
            <WeekSquares
              squares={g.squares}
              color={color}
              label={(met, weeks) =>
                `${g.habit.title}: met ${met} of the last ${weeks} weeks, streak ${g.streak}`
              }
            />
            <span className="pl-[18px] text-[13px] text-muted-foreground">{g.cadence}</span>
            {g.streak > 0 && (
              <span aria-hidden="true" className="text-right text-[13px] text-muted-foreground">
                {g.streak === 1 ? "1 week in a row" : `${g.streak} weeks in a row`}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
