import { resolveAreaId } from "@/modules/integrations/domain/areas";
import {
  LOCATION_MAX,
  MeetingLinkSchema,
  NOTES_MAX,
  WEEKDAYS,
  addDays,
  formatRule,
  minuteOfDay,
  presetOf,
  repeatPresets,
  wallTimeToInstant,
  type CalendarItem,
  type EventPatch,
  type RepeatRule,
  type TimingInput,
} from "@/modules/events/domain";
import type { LifeArea } from "@/modules/life-areas/domain";
import {
  LocalDateSchema,
  canonicalInstant,
  localDateAt,
  zoneOffsetMs,
  type Instant,
  type LifeAreaId,
  type LocalDate,
  type TimeZoneId,
} from "@/modules/shared/domain";

/** What the card edits: wall times in the profile zone, an inclusive all-day end, text as typed. */
export interface Draft {
  title: string;
  allDay: boolean;
  startDate: LocalDate;
  startMinute: number;
  endDate: LocalDate;
  endMinute: number;
  /** The stored start, kept so an edit that leaves the start alone can't shift it (fall-back's repeated hour). */
  startAt: Instant | null;
  lifeAreaId: LifeAreaId | null;
  /** The user chose the area, so the title rules no longer set it. */
  areaPicked: boolean;
  location: string;
  meetingLink: string;
  notes: string;
  busy: boolean;
  /** The repeat rule, its `until` as a local date (what the user picks); null: does not repeat. */
  rule: RepeatRule | null;
}

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const MIN_RANGE_MS = 15 * 60_000;
const LAST_START = 23 * 60;
// Times an all-day draft falls back to if "All day" is switched off.
const ALL_DAY_START = 9 * 60;

function wallOf(at: Instant | number, zone: TimeZoneId) {
  const instant = typeof at === "number" ? canonicalInstant(at) : at;
  const date = localDateAt(Date.parse(instant), zone) as LocalDate;
  return { date, minute: minuteOfDay(instant, date, zone) };
}

export function draftFrom(item: CalendarItem, zone: TimeZoneId): Draft {
  const t = item.timing;
  if (t.kind === "due") throw new Error("Due items aren't edited");
  const fields = {
    title: item.title,
    lifeAreaId: item.lifeAreaId,
    areaPicked: false,
    location: item.location ?? "",
    meetingLink: item.meetingLink ?? "",
    notes: item.notes ?? "",
    busy: item.busy,
    rule: item.rule && localUntil(item.rule, zone),
  };
  if (t.kind === "all_day") {
    return {
      ...fields,
      allDay: true,
      startDate: t.startDate,
      startMinute: ALL_DAY_START,
      endDate: addDays(t.endDate, -1), // shown inclusive
      endMinute: ALL_DAY_START + 60,
      startAt: null,
    };
  }
  const start = wallOf(t.start, zone);
  const end = wallOf(t.end, zone);
  return {
    ...fields,
    allDay: false,
    startDate: start.date,
    startMinute: start.minute,
    endDate: end.date,
    endMinute: end.minute,
    startAt: t.start,
  };
}

/** A one-hour event at the half hour under `minute` (capped at 23:00), in absolute time. */
export function newDraft(date: LocalDate, minute: number, zone: TimeZoneId): Draft {
  const blank: Draft = {
    title: "",
    allDay: false,
    startDate: date,
    startMinute: 0,
    endDate: date,
    endMinute: 60,
    startAt: null,
    lifeAreaId: null,
    areaPicked: false,
    location: "",
    meetingLink: "",
    notes: "",
    busy: true,
    rule: null,
  };
  return withStart(blank, date, Math.min(Math.floor(minute / 30) * 30, LAST_START), zone);
}

/**
 * A new event from `startMinute` to `endMinute` of `date` (1440 is midnight after it). A start in
 * spring-forward's gap moves forward by the gap; the range never ends before 15 minutes after it.
 */
export function rangeDraft(
  date: LocalDate,
  startMinute: number,
  endMinute: number,
  zone: TimeZoneId,
): Draft {
  const [endDate, endWall] = endMinute >= 1440 ? [addDays(date, 1), 0] : [date, endMinute];
  const startMs = Date.parse(wallTimeToInstant(date, startMinute, zone));
  const startAt = canonicalInstant(startMs);
  const endMs = Math.max(
    Date.parse(endInstant(endDate, endWall, zone, startAt)),
    startMs + MIN_RANGE_MS,
  );
  const start = wallOf(startMs, zone);
  const end = wallOf(endMs, zone);
  return {
    ...newDraft(date, startMinute, zone),
    startDate: start.date,
    startMinute: start.minute,
    endDate: end.date,
    endMinute: end.minute,
    startAt,
  };
}

/**
 * A stored timed `until` as the local date it falls on.
 * shortcut: the card knows only the profile zone, not the event's; they differ only for an event
 * authored in another zone, and then only when its until is changed (Custom, Task 6).
 */
function localUntil(rule: RepeatRule, zone: TimeZoneId): RepeatRule {
  const { end } = rule;
  if (end.kind !== "until" || LocalDateSchema.safeParse(end.until).success) return rule;
  return {
    ...rule,
    end: { kind: "until", until: localDateAt(Date.parse(end.until), zone) as LocalDate },
  };
}

/** Rules compare as RRULEs with weekly days as a set; the week start only counts above interval 1. */
const ruleKey = (rule: RepeatRule | null) =>
  rule &&
  formatRule(
    rule.freq === "weekly"
      ? {
          ...rule,
          days: WEEKDAYS.filter((d) => rule.days.includes(d)),
          weekStart: rule.interval > 1 ? rule.weekStart : "MO",
        }
      : rule,
  );

/**
 * The rule once the start date moves from `from` to `to`: a preset the user picked follows the new
 * start ("Weekly on Tuesday" → "Weekly on Wednesday"). The event's own rule (`own`) stays, so
 * moving one date of a series doesn't change the series; so does a custom rule.
 */
export function followStart(
  rule: RepeatRule | null,
  own: RepeatRule | null,
  from: LocalDate,
  to: LocalDate,
): RepeatRule | null {
  if (!rule || from === to || ruleKey(rule) === ruleKey(own)) return rule;
  const id = presetOf(rule, from);
  const weekStart = rule.freq === "weekly" ? rule.weekStart : "MO";
  return repeatPresets(to, weekStart).find((p) => p.id === id)?.rule ?? rule;
}

/** Moves the start and keeps the duration (absolute time; whole days when all day). */
export function withStart(draft: Draft, date: LocalDate, minute: number, zone: TimeZoneId): Draft {
  if (draft.allDay) {
    const days = Math.round((Date.parse(draft.endDate) - Date.parse(draft.startDate)) / DAY_MS);
    return {
      ...draft,
      startDate: date,
      startMinute: minute,
      endDate: addDays(date, days),
      startAt: null,
    };
  }
  const t = timingOf(draft, zone) as Extract<TimingInput, { kind: "timed" }>;
  const duration = Date.parse(t.end) - Date.parse(t.start);
  const startMs = Date.parse(wallTimeToInstant(date, minute, zone));
  const start = wallOf(startMs, zone);
  const end = wallOf(startMs + duration, zone);
  return {
    ...draft,
    startDate: start.date,
    startMinute: start.minute,
    endDate: end.date,
    endMinute: end.minute,
    startAt: canonicalInstant(startMs),
  };
}

export function timingOf(draft: Draft, zone: TimeZoneId): TimingInput {
  if (draft.allDay) {
    return { kind: "all_day", startDate: draft.startDate, endDate: addDays(draft.endDate, 1) };
  }
  const kept = draft.startAt;
  const unchanged = kept && wallOf(kept, zone);
  const start =
    unchanged && unchanged.date === draft.startDate && unchanged.minute === draft.startMinute
      ? kept
      : wallTimeToInstant(draft.startDate, draft.startMinute, zone);
  return { kind: "timed", start, end: endInstant(draft.endDate, draft.endMinute, zone, start) };
}

/** An end in fall-back's repeated hour is the second one when the first isn't after the start. */
export function endInstant(
  date: LocalDate,
  minute: number,
  zone: TimeZoneId,
  start: Instant,
): Instant {
  const first = Date.parse(wallTimeToInstant(date, minute, zone));
  if (first > Date.parse(start)) return canonicalInstant(first);
  const after = zoneOffsetMs(first + DAY_MS, zone);
  const second = first + zoneOffsetMs(first, zone) - after;
  return canonicalInstant(second > first && zoneOffsetMs(second, zone) === after ? second : first);
}

const text = (value: string) => value.trim() || null;

/** An http(s) link, safe to render as an href. */
export const isMeetingLink = (value: string) => MeetingLinkSchema.safeParse(value).success;

/** Fields the form marks invalid. A save never sends them, so the stored value stays. */
export function invalidFields(draft: Draft, zone: TimeZoneId) {
  const t = timingOf(draft, zone);
  return {
    end: t.kind === "timed" ? Date.parse(t.end) <= Date.parse(t.start) : t.endDate <= t.startDate,
    meetingLink: draft.meetingLink.trim() !== "" && !isMeetingLink(draft.meetingLink),
    // Imported text can be longer than an edit may be.
    location: draft.location.trim().length > LOCATION_MAX,
    notes: draft.notes.trim().length > NOTES_MAX,
  };
}

/** The changed fields, or null. An empty title is dropped (keep the old one), as are invalid fields. */
export function patchOf(before: Draft, after: Draft, zone: TimeZoneId): EventPatch | null {
  const patch: EventPatch = {};
  const invalid = invalidFields(after, zone);
  const title = after.title.trim();
  if (title !== "" && title !== before.title.trim()) patch.title = title;
  const timing = timingOf(after, zone);
  if (!invalid.end && JSON.stringify(timing) !== JSON.stringify(timingOf(before, zone))) {
    patch.timing = timing;
  }
  if (after.lifeAreaId !== before.lifeAreaId) patch.lifeAreaId = after.lifeAreaId;
  for (const key of ["location", "notes", "meetingLink"] as const) {
    if (text(after[key]) === text(before[key])) continue;
    if (invalid[key]) continue;
    patch[key] = text(after[key]);
  }
  if (after.busy !== before.busy) patch.busy = after.busy;
  if (ruleKey(after.rule) !== ruleKey(before.rule)) patch.rule = after.rule;
  return Object.keys(patch).length > 0 ? patch : null;
}

/** A new event's create input, or null when the title is empty (the event is discarded). */
export function newEventOf(draft: Draft, zone: TimeZoneId) {
  const title = draft.title.trim();
  if (title === "") return null;
  const invalid = invalidFields(draft, zone);
  const timing = timingOf(draft, zone);
  return {
    title,
    // An end at or before the start isn't sent: the event keeps its default length.
    timing: !invalid.end
      ? timing
      : timing.kind === "timed"
        ? { ...timing, end: canonicalInstant(Date.parse(timing.start) + HOUR_MS) }
        : { ...timing, endDate: addDays(timing.startDate, 1) },
    lifeAreaId: draft.lifeAreaId,
    location: text(draft.location),
    meetingLink: invalid.meetingLink ? null : text(draft.meetingLink),
    notes: text(draft.notes),
    busy: draft.busy,
    ...(draft.rule && { rule: draft.rule }),
  };
}

/** A new event's area follows the title rules until the user picks one. */
export function withTitleArea(draft: Draft, areas: readonly LifeArea[]): Draft {
  if (draft.areaPicked) return draft;
  return { ...draft, lifeAreaId: resolveAreaId(draft.title, { defaultLifeAreaId: null }, areas) };
}
