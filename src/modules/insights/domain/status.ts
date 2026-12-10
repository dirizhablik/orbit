import { hoursText } from "./time";

export type StatusInput = {
  areaName: string;
  thisWeek: number;
  average: number;
  /** Minutes of the 8 full weeks, oldest first. */
  fullWeeks: number[];
  /** `never`: no occurrence in the window, so `days` counts from the window start or creation. */
  slipping: { title: string; days: number; never: boolean } | null;
  steady: { title: string; weeks: number } | null;
};

const within25 = (value: number, average: number) => Math.abs(value - average) <= average * 0.25;

/** The one-line "Orbit:" status for an area; the first template that applies. */
export function statusLine(i: StatusInput): string | null {
  if (i.slipping) {
    const { title, days, never } = i.slipping;
    return never ? `No ${title} in ${days} days.` : `${title} last happened ${days} days ago.`;
  }

  if (i.thisWeek >= 1.5 * i.average && i.thisWeek >= i.average + 120) {
    const lighter = trailingRun(i.fullWeeks, (m) => m < i.thisWeek);
    if (lighter >= 2) return `Your heaviest ${i.areaName} week in ${lighter} weeks.`;
  }

  if (i.thisWeek === 0) {
    const empty = trailingRun(i.fullWeeks, (m) => m === 0);
    if (empty >= 2 && i.fullWeeks.some((m) => m > 0))
      return `Nothing in ${i.areaName} for ${empty} weeks.`;
  }

  if (i.steady && i.steady.weeks >= 3)
    return `${i.steady.weeks} steady weeks of ${i.steady.title}.`;

  if (i.average > 0) {
    const h = hoursText(i.thisWeek);
    return within25(i.thisWeek, i.average)
      ? `${h} this week, about your usual.`
      : `${h} this week, ${hoursText(i.average)} on average.`;
  }
  return null;
}

/** Length of the run of matching values at the end of the list. */
function trailingRun(values: readonly number[], test: (m: number) => boolean): number {
  let n = 0;
  for (let k = values.length - 1; k >= 0 && test(values[k]!); k--) n++;
  return n;
}

const names = (xs: string[]) => xs.join(" and ");

/** Me's weekly lead sentence, for any set of areas. */
export function meLead(rows: Array<{ name: string; thisWeek: number; average: number }>): string {
  const top = [...rows]
    .filter((r) => r.thisWeek > 0)
    .sort((a, b) => b.thisWeek - a.thisWeek)
    .slice(0, 2);
  if (top.length === 0) return "Nothing on your calendar this week yet.";
  const named = new Set(top.map((r) => r.name));
  const steady = rows
    .filter(
      (r) =>
        !named.has(r.name) && r.average >= 60 && r.thisWeek > 0 && within25(r.thisWeek, r.average),
    )
    .slice(0, 2);
  const nothing = rows.filter((r) => r.average >= 60 && r.thisWeek === 0).slice(0, 2);
  return [
    `Mostly ${names(top.map((r) => r.name))} this week.`,
    steady.length ? `${names(steady.map((r) => r.name))} held steady.` : "",
    nothing.length ? `${names(nothing.map((r) => r.name))} got nothing.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}
