import { addDays, wallTimeToInstant } from "@/modules/events/domain";
import type { CalendarItem } from "@/modules/events/domain/calendar";
import {
  utcMs,
  zoneOffsetMs,
  type Instant,
  type LocalDate,
  type TimeZoneId,
} from "@/modules/shared/domain";
import type { SleepOverride } from "./override";
import { sleepTarget, usualNight, type Routine } from "./routine";

/** One night's sleep; `after`/`before` name what pushed it and never leave the browser and notices. */
export type SleepBasic = {
  kind: "sleep";
  key: `${LocalDate}:sleep`;
  night: LocalDate;
  start: Instant;
  end: Instant;
  /** The routine's night, in minutes after the night date's midnight. */
  usual: { bed: number; wake: number };
  moved: boolean;
  short: boolean;
  pinned: boolean;
  past: boolean;
  after: string | null;
  before: string | null;
};

const DAY_MINUTES = 1440;
const MINUTE_MS = 60_000;
const MOVED_AT = 45;
const EARLIER_AT_MOST = 120;
const SHORT_BY = 60;
/** How far past the usual wake a morning item still pulls the night. */
const MORNING_REACH = 720;

/** `minute` after `night`'s local midnight as an instant; 1500 is 01:00 on the next date. */
function nightInstant(night: LocalDate, minute: number, zone: TimeZoneId): Instant {
  const days = Math.floor(minute / DAY_MINUTES);
  return wallTimeToInstant(addDays(night, days), minute - days * DAY_MINUTES, zone);
}

/**
 * The night that starts on `night`, placed as close to the routine's as the busy items and walks
 * around it allow (spec §1). Works in wall-clock minutes after the night date's midnight, so DST
 * nights are neither short nor moved. Null when the calendar already has the night (a busy event
 * over half of it) or the routine plans no sleep. `now` only sets `past`.
 */
export function planNight(input: {
  night: LocalDate;
  zone: TimeZoneId;
  items: readonly CalendarItem[];
  walks: readonly { start: Instant; end: Instant }[];
  routine: Routine;
  override: SleepOverride | null;
  now: Instant;
}): SleepBasic | null {
  const { night, zone, routine, override } = input;
  const target = sleepTarget(routine);
  const usual = usualNight(routine);
  const [y = NaN, m = NaN, d = NaN] = night.split("-").map(Number);
  const midnight = utcMs(y, m, d, 0, 0, 0);
  const wallOf = (at: Instant) => {
    const ms = Date.parse(at);
    return Math.floor((ms + zoneOffsetMs(ms, zone) - midnight) / MINUTE_MS);
  };

  let bed: number;
  let wake: number;
  let after: string | null = null;
  let before: string | null = null;
  if (override) {
    bed = override.bed < 720 ? override.bed + DAY_MINUTES : override.bed;
    wake = bed + ((((override.wake - bed) % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES);
  } else {
    if (target === 0) return null;
    const items = input.items.flatMap((i) =>
      i.busy && i.timing.kind === "timed"
        ? [{ title: i.title, from: wallOf(i.timing.start), to: wallOf(i.timing.end) }]
        : [],
    );
    const overlap = (i: { from: number; to: number }) =>
      Math.min(i.to, usual.wake) - Math.max(i.from, usual.bed);
    if (items.some((i) => overlap(i) >= target / 2)) return null;

    const mid = usual.bed + target / 2;
    const isEvening = (i: { from: number; to: number }) => i.from < mid && i.to > usual.bed;
    const isMorning = (i: { from: number }) => i.from >= mid && i.from < usual.wake + MORNING_REACH;
    const all = [
      ...items,
      ...input.walks.map((w) => ({ from: wallOf(w.start), to: wallOf(w.end) })),
    ];
    const edge = Math.max(-Infinity, ...all.filter(isEvening).map((i) => i.to));
    const morning = Math.min(Infinity, ...all.filter(isMorning).map((i) => i.from));
    bed = Math.max(
      edge,
      usual.bed - EARLIER_AT_MOST,
      Math.min(Math.max(usual.bed, edge), morning - target),
    );
    // Never before bed: an evening item can run past a morning one.
    wake = Math.max(bed, Math.min(bed + target, morning));

    // Titles come from items, not walks: the walk home is "after Party", the walk to class "Class".
    const last = items
      .filter((i) => i.from < mid)
      .reduce<(typeof items)[number] | null>((a, i) => (a && a.to >= i.to ? a : i), null);
    const first = items
      .filter(isMorning)
      .reduce<(typeof items)[number] | null>((a, i) => (a && a.from <= i.from ? a : i), null);
    if (edge > usual.bed) after = last?.title ?? null;
    if (wake === morning && (wake < bed + target || bed < usual.bed)) before = first?.title ?? null;
  }

  const end = nightInstant(night, wake, zone);
  return {
    kind: "sleep",
    key: `${night}:sleep`,
    night,
    start: nightInstant(night, bed, zone),
    end,
    usual,
    moved: Math.abs(bed - usual.bed) >= MOVED_AT || Math.abs(wake - usual.wake) >= MOVED_AT,
    short: wake - bed <= target - SHORT_BY,
    pinned: override !== null,
    past: Date.parse(end) <= Date.parse(input.now),
    after,
    before,
  };
}
