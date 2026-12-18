import { formatDuration } from "@/modules/shared/domain";
import type { AssistantAnswer, AssistantContext } from "./answer";
import { daysSince } from "./free-time";

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
/** To the nearest half hour, as "12h 30m". */
const hours = (minutes: number) => formatDuration(Math.round(minutes / 30) * 30);

/** "How is my week going?": Me's lead and up to three facts, each only when there's data for it. */
export function weekRecap(ctx: AssistantContext): AssistantAnswer {
  const { lead, bars, goals } = ctx.me;
  const thisWeek = sum(bars.map((b) => b.thisWeek));
  const usual = sum(bars.map((b) => b.average));
  // This week's square is true once its target is met, else null (see habitSquares).
  const kept = goals.filter((g) => g.squares.at(-1) === true).length;
  const slipping = ctx.slipping[0];
  const facts = [
    thisWeek > 0
      ? `${hours(thisWeek)} so far this week${usual > 0 ? `, against ${hours(usual)} by now in a usual week` : ""}.`
      : null,
    goals.length > 0
      ? `You've kept ${kept} of ${goals.length} ${goals.length === 1 ? "habit" : "habits"} this week.`
      : null,
    slipping ? `${slipping.label}: ${daysSince(slipping.days)}.` : null,
  ].filter((line) => line !== null);
  return {
    lines: [lead, ...facts],
    actions: [{ label: "Open Me", kind: "open", href: "/me" }],
    misfits: [],
    picker: null,
  };
}
