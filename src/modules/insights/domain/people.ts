import type { Person } from "@/modules/life-areas/domain/person";
import { localDateAt, type LocalDate, type TimeZoneId } from "@/modules/shared/domain";
import { daysBetween, type Span } from "./time";

/** The name as a whole word, case-insensitive; letters and digits (any script) are word characters. */
export function nameMatches(title: string, name: string): boolean {
  const escaped = name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (!escaped) return false;
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "iu").test(title);
}

export function personLastSeen(person: Person, pastSpans: readonly Span[]): LocalDate | null {
  const dates = pastSpans.filter((s) => nameMatches(s.title, person.name)).map((s) => s.date);
  if (person.lastSeenOn) dates.push(person.lastSeenOn);
  return dates.length ? dates.reduce((a, b) => (b > a ? b : a)) : null;
}

/** The soonest upcoming event that mentions them. */
export function personPlanned(person: Person, upcoming: readonly Span[]): Span | null {
  const hits = upcoming.filter((s) => nameMatches(s.title, person.name));
  return hits.length ? hits.reduce((a, b) => (b.start < a.start ? b : a)) : null;
}

export function personOverdue(
  person: Person,
  lastSeen: LocalDate | null,
  today: LocalDate,
  zone: TimeZoneId,
): { days: number; never: boolean } | null {
  const from = lastSeen ?? (localDateAt(Date.parse(person.createdAt), zone) as LocalDate);
  const days = daysBetween(from, today);
  return days > person.everyDays ? { days, never: lastSeen === null } : null;
}
