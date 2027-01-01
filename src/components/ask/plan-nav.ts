import type { AssistantAction } from "@/modules/assistant/domain/answer";
import { parseWeekParam, weekStartOf } from "@/modules/events/domain";
import {
  LocalDateSchema,
  localDateAt,
  type LocalDate,
  type TimeZoneId,
} from "@/modules/shared/domain";

/** The earliest local date among the plan's unapplied timed changes, or null when it has none. */
export function firstChangeDate(
  actions: readonly AssistantAction[],
  applied: Record<number, string>,
  zone: TimeZoneId,
): LocalDate | null {
  const starts = actions.flatMap((action, n): string[] => {
    if (n in applied) return [];
    switch (action.kind) {
      case "add_event":
        return [action.event.start];
      case "add_events":
        return action.events.map((e) => e.start);
      case "edit_event":
        return [action.start, action.was.start];
      case "cancel_event":
        return action.was ? [action.was.start] : [];
      case "schedule_task":
        return [action.start];
      case "schedule_tasks":
        return action.tasks.map((t) => t.start);
      default:
        return [];
    }
  });
  const dates = starts.map((s) => LocalDateSchema.parse(localDateAt(Date.parse(s), zone)));
  return dates.length ? dates.reduce((a, b) => (b < a ? b : a)) : null;
}

/** Where to go to see `date`: null when the page already shows it. */
export function planHref(
  at: { pathname: string; search: URLSearchParams },
  date: LocalDate,
  today: LocalDate,
  weekStartsOn: "monday" | "sunday",
  phone: boolean,
): string | null {
  const day = date === today ? "/" : `/?date=${date}`;
  const week = `/week?start=${weekStartOf(date, weekStartsOn)}`;
  if (at.pathname === "/") return (at.search.get("date") ?? today) === date ? null : day;
  if (at.pathname === "/week") {
    if (at.search.get("view") === "month") return null; // the month stays; its days are marked
    const shown = parseWeekParam(at.search.get("start") ?? undefined, today, weekStartsOn);
    return weekStartOf(date, weekStartsOn) === shown ? null : week;
  }
  return phone ? day : week;
}
