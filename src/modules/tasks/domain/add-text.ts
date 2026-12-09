import { z } from "zod";
import { addDays } from "@/modules/events/domain/navigation";
import { wallTimeToInstant } from "@/modules/events/domain/recurrence";
import type { LifeArea } from "@/modules/life-areas/domain";
import {
  LifeAreaIdSchema,
  LocalDateSchema,
  localDateAt,
  zoneOffsetMs,
  type Instant,
  type LocalDate,
  type TimeZoneId,
} from "@/modules/shared/domain";
import {
  EstimateSchema,
  TaskDeadlineSchema,
  TaskTitleSchema,
  taskFromText,
  type TaskDeadline,
} from "./task";

const MinuteOfDaySchema = z.number().int().min(0).max(1440);

/** What the add bar understood from its text (spec §4). Shared by browser and server. */
export const AddDraftSchema = z.object({
  title: TaskTitleSchema,
  lifeAreaId: LifeAreaIdSchema.nullable(),
  minutes: EstimateSchema,
  day: LocalDateSchema.nullable(),
  /** Wall-clock minutes from midnight in the profile zone; 1440 is "midnight", the end of the day. */
  minute: MinuteOfDaySchema.nullable(),
  /** Where a day-without-time search starts ("tonight" = 1080). */
  searchFrom: MinuteOfDaySchema.nullable(),
  due: TaskDeadlineSchema.nullable(),
  question: z.boolean(),
  matched: z.object({
    day: z.string().optional(),
    time: z.string().optional(),
    length: z.string().optional(),
    due: z.string().optional(),
  }),
});
export type AddDraft = z.infer<typeof AddDraftSchema>;

/** A question for Ask Orbit, not a task. do/does/is/am/will/when only count with a "?" (spec §4). */
export function isQuestion(text: string): boolean {
  return /\?\s*$|^\s*(?:can|could|should|would|what|how|why)\b|free time|what should i do/i.test(
    text,
  );
}

const H = "(?:1[0-2]|0?[1-9])";
const MM = "[0-5]\\d";
const WEEKDAYS = "montuewedthufrisatsun";
const MONTHS = "janfebmaraprmayjunjulaugsepoctnovdec";
const DAY =
  "(?:\\b(?<rel>today|tomorrow)\\b" +
  `|(?:(?<!:)\\b(?<pt>(?<ph>1[01]|0?[1-9])(?::(?<pmin>${MM}))?)\\s+)?\\b(?<tonight>tonight)(?:\\s+(?:at\\s+)?(?<tt>(?<th>1[01]|0?[1-9])(?::(?<tm>${MM}))?(?:\\s*pm)?)(?![:\\d]|\\s*am\\b|\\s*(?:pm\\s*)?(?:-|–|to\\b)))?\\b` +
  "|(?<!\\bevery\\s+)\\b(?:this\\s+|(?<next>next\\s+))?(?<wd>mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\\b" +
  "|\\b(?<mon>jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?\\s+(?<md>[0-3]?\\d)(?:st|nd|rd|th)?\\b(?!\\s*(?:am|pm)\\b|:)" +
  "|(?<![\\d/])(?<nm>1[0-2]|0?[1-9])\\/(?<nd>[0-3]?\\d)(?![\\d/]|\\s*(?:h|hrs?|hours?|m|mins?|minutes?)\\b))";
// A bare hour ("7") is a time only after "at".
const TIME =
  `(?:(?:\\bfrom\\s+)?\\b(?<rs>${H})(?::(?<rsm>${MM}))?\\s*(?<rsa>am|pm)?\\s*(?:-|–|\\bto\\b)\\s*(?<re>${H})(?::(?<rem>${MM}))?(?:\\s*(?<rea>am|pm)\\b|(?<=(?:am|pm)\\s*(?:-|–|\\bto\\b)\\s*${H}(?::${MM})?)(?![:\\d]))` +
  `|\\b(?<ch>${H})(?::(?<cm>${MM}))?\\s*(?<ca>am|pm)\\b` +
  "|\\b(?<word>noon|midnight)\\b" +
  `|(?<=\\bat\\s+)(?<bh>${H})(?::(?<bm>${MM}))?(?![:\\d]))`;

const DUE_RE = new RegExp(
  `\\bdue\\s+(?:by\\s+|on\\s+)?${DAY}(?:\\s+(?:(?:at|by)\\s+)?${TIME})?`,
  "i",
);
const DAY_RE = new RegExp(DAY, "i");
const TIME_RE = new RegExp(`(?:\\bat\\s+)?${TIME}`, "i");
const LENGTH_RE =
  /(?:\bfor\s+)?(?<![\w./])(?<n>\d+(?:\.\d+)?|\.\d+)\s*(?<u>h|hrs?|hours?|m|mins?|minutes?)\b/i;
const CUT = "";

type Groups = Partial<Record<string, string>>;
type Clock = { today: LocalDate; weekday: number; minute: number };

const num = (value: string | undefined) => Number(value ?? 0);
const toMinute = (h: string | undefined, mm: string | undefined, meridiem: string) =>
  ((num(h) % 12) + (meridiem.toLowerCase() === "pm" ? 12 : 0)) * 60 + num(mm);
const toLength = (minutes: number) => Math.min(480, Math.max(15, Math.round(minutes / 15) * 15));

/** The time a match names, and the length when it is a range. */
function timeOf(g: Groups, evening = false): { minute: number; length?: number } | null {
  if (g.re !== undefined) {
    // "11-1pm", "11am-1": an end without am/pm takes whichever meridiem gives the shorter block.
    const options = (h?: string, mm?: string, m?: string) =>
      (m ? [m] : ["am", "pm"]).map((x) => toMinute(h, mm, x));
    const blocks = options(g.rs, g.rsm, g.rsa).flatMap((start) =>
      options(g.re, g.rem, g.rea).map((end) => ({
        start,
        length: (end - start + 1440) % 1440 || 1440,
      })),
    );
    const best = blocks.reduce((a, b) => (b.length < a.length ? b : a));
    return { minute: best.start, length: best.length };
  }
  if (g.ch !== undefined && g.ca !== undefined) {
    // "12am" alone is midnight, the end of the day, like "midnight".
    const midnight = num(g.ch) === 12 && num(g.cm) === 0 && g.ca.toLowerCase() === "am";
    return { minute: midnight ? 1440 : toMinute(g.ch, g.cm, g.ca) };
  }
  if (g.word !== undefined) return { minute: g.word.toLowerCase() === "noon" ? 720 : 1440 };
  if (g.bh !== undefined) {
    const h = num(g.bh);
    const pm = h < 12 && (evening || h <= 7); // 1–7 pm, 8–11 am, 12 noon; any hour tonight is pm
    return { minute: (pm ? h + 12 : h) * 60 + num(g.bm) };
  }
  // "tonight 9" and "9 tonight" are 9pm
  if ((g.th ?? g.ph) !== undefined)
    return { minute: (num(g.th ?? g.ph) + 12) * 60 + num(g.tm ?? g.pmin) };
  return null;
}

function realDate(year: number, month: number, day: number): LocalDate | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return LocalDateSchema.parse(date.toISOString().slice(0, 10));
}

/** A month and day that has already passed this year means next year's. */
function nextDate(month: number, day: number, today: LocalDate): LocalDate | null {
  const year = Number(today.slice(0, 4));
  const date = realDate(year, month, day);
  return date !== null && date < today ? realDate(year + 1, month, day) : date;
}

/** The date a day match names; a bare weekday that is today with a passed time means next week's. */
function dayOf(g: Groups, minute: number | null, clock: Clock): LocalDate | null {
  if (g.tonight !== undefined || g.rel?.toLowerCase() === "today") return clock.today;
  if (g.rel !== undefined) return addDays(clock.today, 1);
  if (g.wd !== undefined) {
    const diff = (WEEKDAYS.indexOf(g.wd.slice(0, 3).toLowerCase()) / 3 + 8 - clock.weekday) % 7;
    if (g.next !== undefined) return addDays(clock.today, diff + 7);
    const passed = diff === 0 && minute !== null && minute <= clock.minute;
    return addDays(clock.today, passed ? 7 : diff);
  }
  if (g.mon !== undefined) {
    return nextDate(
      MONTHS.indexOf(g.mon.slice(0, 3).toLowerCase()) / 3 + 1,
      num(g.md),
      clock.today,
    );
  }
  if (g.nm !== undefined) return nextDate(num(g.nm), num(g.nd), clock.today);
  return null;
}

/**
 * Reads a day, time, length and due from add-bar text (spec §2). The matched words are cut out
 * and the rest goes through `taskFromText`, so title, area and default length match the Inbox add.
 * Pure: the clock and the profile zone come in through `ctx`.
 */
export function readAddText(
  text: string,
  ctx: { now: Instant; zone: TimeZoneId; areas: readonly LifeArea[] },
): AddDraft {
  const nowMs = Date.parse(ctx.now);
  const today = LocalDateSchema.parse(localDateAt(nowMs, ctx.zone));
  const clock: Clock = {
    today,
    weekday: new Date(`${today}T00:00:00Z`).getUTCDay() || 7,
    minute: Math.floor(((nowMs + zoneOffsetMs(nowMs, ctx.zone)) % 86_400_000) / 60_000),
  };

  let rest = ` ${text} `;
  const find = (re: RegExp) => {
    const m = rest.match(re);
    if (m?.index === undefined) return null;
    const index = m.index;
    const cut = () => {
      rest = `${rest.slice(0, index)} ${CUT} ${rest.slice(index + m[0].length)}`;
      return m[0].trim();
    };
    return { g: (m.groups ?? {}) as Groups, cut };
  };
  const matched: AddDraft["matched"] = {};

  let due: TaskDeadline | null = null;
  const dueMatch = find(DUE_RE);
  if (dueMatch) {
    const t = timeOf(dueMatch.g);
    const date = dayOf(dueMatch.g, t?.minute ?? null, clock);
    if (date !== null) {
      due = t
        ? { kind: "instant", at: wallTimeToInstant(date, t.minute, ctx.zone) }
        : { kind: "date", date, timeZone: ctx.zone };
      matched.due = dueMatch.cut();
    }
  }

  let dayGroups: Groups | null = null;
  const dayMatch = find(DAY_RE);
  if (dayMatch && dayOf(dayMatch.g, null, clock) !== null) {
    dayGroups = dayMatch.g;
    matched.day = dayMatch.cut();
  }

  const tonightTime = dayGroups?.tt ?? dayGroups?.pt;
  let time = tonightTime !== undefined ? timeOf(dayGroups!) : null;
  if (time !== null) matched.time = tonightTime;
  else {
    const timeMatch = find(TIME_RE);
    time = timeMatch && timeOf(timeMatch.g, dayGroups?.tonight !== undefined);
    if (timeMatch && time) matched.time = timeMatch.cut();
  }
  const minute = time?.minute ?? null;

  let length: number | null = null;
  const lengthMatch = find(LENGTH_RE);
  if (lengthMatch) {
    const n = Number(lengthMatch.g.n);
    length = toLength(lengthMatch.g.u?.[0]?.toLowerCase() === "h" ? n * 60 : n);
    matched.length = lengthMatch.cut();
  }

  const day = dayGroups
    ? dayOf(dayGroups, minute, clock)
    : minute === null
      ? null
      : minute > clock.minute
        ? today
        : addDays(today, 1); // a time with no day: today while it is still ahead

  const left = rest
    .replace(new RegExp(`(?:\\b(?:on|at|for|from|by)\\s+)+(?=${CUT})`, "gi"), "")
    .replaceAll(CUT, " ")
    .replace(/\s+/g, " ")
    .trim();
  // A title made only of read words keeps the original text.
  const defaults = taskFromText(left || text, ctx.areas);

  return {
    title: defaults.title,
    lifeAreaId: defaults.lifeAreaId,
    minutes:
      length ?? (time?.length !== undefined ? toLength(time.length) : defaults.estimateMinutes),
    day,
    minute,
    searchFrom: dayGroups?.tonight !== undefined && minute === null ? 1080 : null,
    due,
    question: isQuestion(text),
    matched,
  };
}
