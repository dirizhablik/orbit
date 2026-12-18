import { addDays, wallTimeToInstant } from "@/modules/events/domain";
import type { CalendarItem } from "@/modules/events/domain/calendar";
import {
  formatDuration,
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
  /** When `after` ends and `before` starts: the item's own times, not a walk's. */
  afterAt: Instant | null;
  beforeAt: Instant | null;
};

/** Wall-clock minutes of `at` after `night`'s local midnight (negative before it, 1440+ after the next). */
export function wallMinutes(at: Instant, night: LocalDate, zone: TimeZoneId): number {
  const [y = NaN, m = NaN, d = NaN] = night.split("-").map(Number);
  const ms = Date.parse(at);
  return Math.floor((ms + zoneOffsetMs(ms, zone) - utcMs(y, m, d, 0, 0, 0)) / MINUTE_MS);
}

/** "about 5h 30m": the hours really slept (a DST night counts its lost or extra hour), to the half hour. */
export function sleptText(sleep: Pick<SleepBasic, "start" | "end">): string {
  const length = (Date.parse(sleep.end) - Date.parse(sleep.start)) / 60_000;
  return `about ${formatDuration(Math.round(length / 30) * 30)}`;
}

const DAY_MINUTES = 1440;
const mod = (m: number) => ((m % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;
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
  const wallOf = (at: Instant) => wallMinutes(at, night, zone);

  let bed: number;
  let wake: number;
  let after: string | null = null;
  let before: string | null = null;
  let afterAt: Instant | null = null;
  let beforeAt: Instant | null = null;
  if (override) {
    // The occurrence of the pinned bed nearest the usual one, so a night shift's noon bed stays on its night.
    bed = usual.bed + mod(override.bed - usual.bed + DAY_MINUTES / 2) - DAY_MINUTES / 2;
    wake = bed + mod(override.wake - bed);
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

    // A walk sides with the item it serves (the walk to an item ends at its start, the walk home
    // starts at its end), so a walk home never sets the morning edge and names its item.
    const walks = input.walks.map((w) => {
      const [from, to] = [wallOf(w.start), wallOf(w.end)];
      const item = items.find((i) => i.from === to) ?? items.find((i) => i.to === from);
      return {
        title: item?.title ?? null,
        from,
        to,
        side: item?.from ?? from,
        // The served item's own times: the notice names the event, not the walk.
        itemFrom: item?.from ?? from,
        itemTo: item?.to ?? to,
      };
    });
    const all = [
      ...items.map((i) => ({ ...i, side: i.from, itemFrom: i.from, itemTo: i.to })),
      ...walks,
    ];
    type Edge = (typeof all)[number];
    const mid = usual.bed + target / 2;
    const pusher = all
      .filter((i) => i.side < mid && i.to > usual.bed)
      .reduce<Edge | null>((a, i) => (a && a.to >= i.to ? a : i), null);
    const puller = all
      .filter((i) => i.side >= mid && i.side < usual.wake + MORNING_REACH)
      .reduce<Edge | null>((a, i) => (a && a.from <= i.from ? a : i), null);
    const edge = pusher?.to ?? -Infinity;
    const morning = puller?.from ?? Infinity;
    bed = Math.max(
      edge,
      usual.bed - EARLIER_AT_MOST,
      Math.min(Math.max(usual.bed, edge), morning - target),
    );
    // Never before bed: an evening item can run past a morning one.
    wake = Math.max(bed, Math.min(bed + target, morning));
    if (edge > usual.bed) {
      after = pusher?.title ?? null;
      afterAt = pusher ? nightInstant(night, pusher.itemTo, zone) : null;
    }
    if (wake === morning && (wake < bed + target || bed < usual.bed)) {
      before = puller?.title ?? null;
      beforeAt = puller ? nightInstant(night, puller.itemFrom, zone) : null;
    }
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
    afterAt,
    beforeAt,
  };
}
