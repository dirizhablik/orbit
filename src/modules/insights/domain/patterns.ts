import { bedMinute, type BasicOverride, type Routine } from "@/modules/basics/domain";
import { addDays, minuteOfDay } from "@/modules/events/domain";
import type { Person } from "@/modules/life-areas/domain/person";
import {
  localDateAt,
  type Instant,
  type LifeAreaId,
  type LocalDate,
  type TimeZoneId,
} from "@/modules/shared/domain";
import type { Task, TaskDeadline } from "@/modules/tasks/domain";
import { nameMatches } from "./people";
import {
  bucketMinutes,
  bucketOfInstant,
  daysBetween,
  hoursText,
  weeklyMinutes,
  type Bucket,
  type Span,
  type Week,
} from "./time";

/** Something Orbit noticed; `strength` is in 0–1 so rules compare. */
export type Pattern = {
  id: string;
  text: string;
  evidence: string;
  source: string;
  strength: number;
};

/** One answered suggestion; `weekday` 0 is Sunday, in the profile zone. */
export type LogEntry = {
  kind: string;
  weekday: number;
  outcome: "accepted" | "dismissed" | "ignored";
};

type Area = { id: LifeAreaId; name: string };

export type PatternInput = {
  zone: TimeZoneId;
  today: LocalDate;
  now: Instant;
  weeks: Week[];
  spans: Span[];
  areas: ReadonlyArray<Area>;
  completed: readonly Task[];
  people: readonly Person[];
  routine: Routine;
  overrides: readonly BasicOverride[];
  log: readonly LogEntry[];
};

type Context = PatternInput & {
  /** Index into `weeks` of the earliest week with a span or a check-off. */
  first: number;
  /** Minutes per area for each full week, oldest first. */
  full: Map<LifeAreaId | null, number>[];
};

const CALENDAR = "From 8 weeks of your calendar";
const TASKS = "From your tasks";
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const PHRASE: Record<Bucket, string> = {
  morning: "in the morning",
  afternoon: "in the afternoon",
  evening: "in the evening",
  night: "at night",
};
const NOUNS = new Map([
  ["habit_slot", "habit"],
  ["meal_fix", "meal"],
  ["snack", "snack"],
  ["end_late", "end-early"],
]);

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const mean = (xs: number[]) => sum(xs) / xs.length;
const weekdayOf = (date: LocalDate) => new Date(`${date}T00:00:00Z`).getUTCDay();
const dateAt = (at: Instant, zone: TimeZoneId) => localDateAt(Date.parse(at), zone) as LocalDate;
const every = (days: number) => (days === 1 ? "day" : `${days} days`);

/** The most frequent value and its count; null when there is none or the top is a tie. */
function mostCommon<T>(values: readonly T[]): [T, number] | null {
  const counts = new Map<T, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  const sorted = [...counts].sort((a, b) => b[1] - a[1]);
  return sorted[0] && sorted[0][1] !== sorted[1]?.[1] ? sorted[0] : null;
}

/** "1:30am", "11pm": minutes after a midnight, on the 12-hour clock. */
function clock(minute: number): string {
  const h = Math.floor(minute / 60) % 24;
  const m = minute % 60;
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""}${h < 12 ? "am" : "pm"}`;
}

/** Index into `weeks` of the earliest week with a span or a check-off; null under 2 full weeks of it. */
export function firstHistoryWeek(
  input: Pick<PatternInput, "spans" | "completed" | "weeks" | "zone">,
): number | null {
  const dates = [
    ...input.spans.map((s) => s.date),
    ...input.completed.flatMap((t) => (t.completedAt ? [dateAt(t.completedAt, input.zone)] : [])),
  ];
  if (dates.length === 0) return null;
  const earliest = dates.reduce((a, b) => (b < a ? b : a));
  const first = input.weeks.findIndex((w) => earliest < w.end);
  const fullCount = input.weeks.length - 1;
  return first === -1 || fullCount - first < 2 ? null : first;
}

/** The 3–5 strongest patterns; none until there are 2 full weeks of history. */
export function patternsFor(input: PatternInput): Pattern[] {
  const first = firstHistoryWeek(input);
  if (first === null) return [];

  const c: Context = {
    ...input,
    first,
    full: weeklyMinutes(input.spans, input.weeks, input.now, "half").slice(0, -1),
  };
  return [
    ...input.areas.flatMap((a) => [crowded(c, a), trend(c, a), when(c, a)]),
    finish(c),
    deadline(c),
    ...input.people.map((p) => person(c, p)),
    late(c),
    meals(c),
    ...saysNo(c.log),
  ]
    .filter((p): p is Pattern => p !== null)
    .sort((a, b) => b.strength - a.strength || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .slice(0, 5);
}

function crowded(c: Context, area: Area): Pattern | null {
  const busiest = c.full
    .map((week, i) => ({ i, total: sum([...week.values()]) }))
    .filter((w) => w.total > 0)
    .sort((a, b) => b.total - a.total)
    .slice(0, Math.ceil(c.full.length / 3));
  if (busiest.length < 3) return null;
  const minutes = c.full.map((week) => week.get(area.id) ?? 0);
  const usual = mean(minutes.slice(-6));
  const inBusy = busiest.map((w) => minutes[w.i]!);
  const k = inBusy.filter((m) => m < usual / 2).length;
  if (k < busiest.length) return null;
  return {
    id: `crowded:${area.id}`,
    text: `In your busiest weeks, ${area.name} drops to almost nothing.`,
    evidence: `${k} of your ${busiest.length} busiest weeks had under half your usual ${area.name} hours.`,
    source: CALENDAR,
    // how far below usual the busy weeks fall: 1 − busy-week mean / usual
    strength: 1 - mean(inBusy) / usual,
  };
}

function trend(c: Context, area: Area): Pattern | null {
  if (c.first > c.full.length - 6) return null; // the 3 weeks before must be inside the history
  const minutes = c.full.map((week) => week.get(area.id) ?? 0);
  const lately = mean(minutes.slice(-3));
  const before = mean(minutes.slice(-6, -3));
  const diff = Math.abs(lately - before);
  if (diff < 120 || diff < before / 2) return null;
  const growing = lately > before;
  return {
    id: `trend:${area.id}`,
    text: `${area.name} is ${growing ? "growing" : "fading"}: ${hoursText(lately)} a week lately, ${growing ? "up" : "down"} from ${hoursText(before)}.`,
    evidence: "Last 3 weeks compared with the 3 before.",
    source: CALENDAR,
    // change relative to the larger side: |lately − before| / max
    strength: diff / Math.max(lately, before),
  };
}

function when(c: Context, area: Area): Pattern | null {
  const from = c.weeks[0]!.start;
  const to = c.weeks.at(-1)!.start;
  const spans = c.spans.filter(
    (s) =>
      (s.lifeAreaId === area.id || s.alsoLifeAreaId === area.id) && s.date >= from && s.date < to,
  );
  if (new Set(spans.map((s) => s.key)).size < 5) return null;
  const row = bucketMinutes(spans, c.zone, "half").get(area.id)!;
  const [bucket, minutes] = (Object.entries(row) as [Bucket, number][]).reduce((a, b) =>
    b[1] > a[1] ? b : a,
  );
  const share = minutes / sum(Object.values(row));
  if (share < 0.7) return null;
  return {
    id: `when:${area.id}`,
    text: `You do most of your ${area.name} ${PHRASE[bucket]}.`,
    evidence: `${Math.round(share * 100)}% of your ${area.name} hours in the last 8 weeks.`,
    source: CALENDAR,
    strength: share, // share of the area's minutes in that bucket
  };
}

function finish(c: Context): Pattern | null {
  const buckets = c.completed.flatMap((t) =>
    t.completedAt ? [bucketOfInstant(t.completedAt, c.zone)] : [],
  );
  const top = mostCommon(buckets);
  if (buckets.length < 8 || !top || top[1] / buckets.length < 0.6) return null;
  return {
    id: "finish",
    text: `You check off most tasks ${PHRASE[top[0]]}.`,
    evidence: `${top[1]} of your last ${buckets.length} check-offs.`,
    source: TASKS,
    strength: top[1] / buckets.length, // share of check-offs in that bucket
  };
}

function dueDate(due: TaskDeadline, zone: TimeZoneId): LocalDate {
  return due.kind === "date" ? due.date : dateAt(due.at, zone);
}

function deadline(c: Context): Pattern | null {
  const early = c.completed.flatMap((t) =>
    t.completedAt && t.due
      ? [daysBetween(dateAt(t.completedAt, c.zone), dueDate(t.due, c.zone))]
      : [],
  );
  const k = early.filter((days) => days === 0 || days === 1).length;
  if (early.length < 5 || k * 2 <= early.length) return null;
  return {
    id: "deadline",
    text: "You finish tasks close to their deadline.",
    evidence: `${k} of your last ${early.length} were done on the due day or the day before.`,
    source: TASKS,
    strength: k / early.length, // share done on the due day or the day before
  };
}

function person(c: Context, p: Person): Pattern | null {
  const now = Date.parse(c.now);
  const seen = [
    ...new Set(
      c.spans
        .filter((s) => Date.parse(s.start) < now && nameMatches(s.title, p.name))
        .map((s) => s.date),
    ),
  ].sort();
  if (seen.length < 3) return null;
  const gap = Math.round(daysBetween(seen[0]!, seen.at(-1)!) / (seen.length - 1));
  return {
    id: `person:${p.id}`,
    text: `You see ${p.name} about every ${every(gap)}.`,
    evidence: `You wanted every ${every(p.everyDays)}.`,
    source: CALENDAR,
    // how far the real gap is from the wanted one: |gap − wanted| / max
    strength: Math.abs(gap - p.everyDays) / Math.max(gap, p.everyDays),
  };
}

function late(c: Context): Pattern | null {
  // Each event: its first day and its last piece (pieces of one event share `key`).
  const events = new Map<string, { date: LocalDate; last: Span }>();
  for (const s of c.spans) {
    const e = events.get(s.key);
    if (!e) events.set(s.key, { date: s.date, last: s });
    else {
      if (s.date < e.date) e.date = s.date;
      if (s.end > e.last.end) e.last = s;
    }
  }
  const from = addDays(c.today, -27);
  const bed = bedMinute(c.routine);
  const now = Date.parse(c.now);
  const nights = new Map<LocalDate, number>(); // start date → latest end, in minutes after its midnight
  for (const { date, last } of events.values()) {
    if (date < from || Date.parse(last.end) > now) continue;
    const end = daysBetween(date, last.date) * 1440 + minuteOfDay(last.end, last.date, c.zone);
    if (end > bed && end > (nights.get(date) ?? 0)) nights.set(date, end);
  }
  if (nights.size < 2) return null;
  const [date, end] = [...nights].reduce((a, b) => (b[1] > a[1] ? b : a));
  return {
    id: "late",
    text: `${nights.size} nights in the last 4 weeks ran past your bedtime.`,
    evidence: `Latest: ${WEEKDAYS[weekdayOf(date)]}, until ${clock(end)}.`,
    source: "From your calendar and routine",
    strength: nights.size / 28, // share of the last 28 nights
  };
}

function meals(c: Context): Pattern | null {
  const start = c.weeks.at(-1)!.start;
  const skipped = c.overrides.filter((o) => o.skipped && o.date >= start && o.date <= c.today);
  if (skipped.length < 2) return null;
  const top = mostCommon(skipped.map((o) => weekdayOf(o.date)));
  return {
    id: "meals",
    text: `You skipped ${skipped.length} meals this week.`,
    evidence: top && top[1] >= 2 ? `Most often on ${WEEKDAYS[top[0]]}s.` : "",
    source: "From your meals",
    // share of this week's meals so far
    strength: skipped.length / (3 * (daysBetween(start, c.today) + 1)),
  };
}

function saysNo(log: readonly LogEntry[]): Pattern[] {
  const groups = new Map<
    string,
    { kind: string; weekday: number } & Record<LogEntry["outcome"], number>
  >();
  for (const e of log) {
    if (!NOUNS.has(e.kind)) continue;
    const id = `no:${e.kind}:${e.weekday}`;
    const g = groups.get(id) ?? {
      kind: e.kind,
      weekday: e.weekday,
      accepted: 0,
      dismissed: 0,
      ignored: 0,
    };
    g[e.outcome]++;
    groups.set(id, g);
  }
  return [...groups].flatMap(([id, g]) => {
    if (g.dismissed < 3 || g.accepted > 0) return [];
    const times = g.dismissed + g.ignored;
    return [
      {
        id,
        text: `You turn down ${NOUNS.get(g.kind)} suggestions for ${WEEKDAYS[g.weekday]}s.`,
        evidence: `${g.dismissed} of ${times} times.`,
        source: "From what you said yes to",
        strength: g.dismissed / times, // share of times shown that were turned down
      },
    ];
  });
}
