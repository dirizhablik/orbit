import { dateLabel, localDateAt, type Instant, type TimeZoneId } from "@/modules/shared/domain";
import type { Task } from "./task";

/** "Due Fri", or "Overdue" once the due day (or instant) has passed; null without a due. */
export function dueText(task: Pick<Task, "due">, now: Instant, zone: TimeZoneId): string | null {
  const { due } = task;
  if (due === null) return null;
  const today = localDateAt(Date.parse(now), due.kind === "date" ? due.timeZone : zone);
  const overdue = due.kind === "date" ? due.date < today : Date.parse(due.at) <= Date.parse(now);
  if (overdue) return "Overdue";
  const date = due.kind === "date" ? due.date : localDateAt(Date.parse(due.at), zone);
  return `Due ${dateLabel(date, localDateAt(Date.parse(now), zone))}`;
}
