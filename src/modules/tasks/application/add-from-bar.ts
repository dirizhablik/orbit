import { addDays, wallTimeToInstant } from "@/modules/events/domain";
import { calendarDays } from "@/modules/integrations/application/views";
import type { IntegrationDeps } from "@/modules/integrations/application/ports";
import { findSlotOnDay } from "@/modules/planning/domain";
import { getProfile } from "@/modules/profile/application/use-cases";
import { requireActor } from "@/modules/shared/application";
import type { Actor } from "@/modules/shared/application";
import {
  canonicalInstant,
  localDateAt,
  rangesOverlap,
  type Instant,
  type LocalDate,
} from "@/modules/shared/domain";
import type { AddDraft } from "../domain";
import { busyRanges } from "./schedule";
import type { TaskDeps } from "./task-repository";

export type AddPlan =
  | { kind: "inbox" }
  | { kind: "slot"; start: Instant; end: Instant; overlaps: { title: string }[] }
  | { kind: "full" }
  | { kind: "past" }
  | { kind: "midnight" };

const MINUTE_MS = 60_000;

/** Where Enter would put a draft: its day's slot (and what it overlaps), or the Inbox. */
export async function planAdd(
  actor: Actor | null,
  draft: AddDraft,
  now: Instant,
  deps: TaskDeps & Pick<IntegrationDeps, "sources" | "items" | "events">,
): Promise<AddPlan> {
  const { userId } = requireActor(actor);
  const { day, minute, minutes } = draft;
  if (day === null) return { kind: "inbox" };
  if (minute !== null && minute + minutes > 1440) return { kind: "midnight" };
  const { timeZone: zone } = await getProfile(actor, deps);
  const today = localDateAt(Date.parse(now), zone) as LocalDate;
  if (day < today) return { kind: "past" };

  // `to` is exclusive: the one local day.
  const { days } = await calendarDays(userId, { from: day, to: addDays(day, 1) }, now, zone, deps);
  const busy = busyRanges(days);

  let start: Instant | null;
  if (minute !== null) {
    start = wallTimeToInstant(day, minute, zone);
    if (day === today && Date.parse(start) < Date.parse(now)) return { kind: "past" };
  } else {
    start = findSlotOnDay({
      busy,
      minutes,
      date: day,
      fromMinute: draft.searchFrom ?? 0,
      now,
      zone,
    });
    if (start === null) return { kind: "full" };
  }
  const slot = { start, end: canonicalInstant(Date.parse(start) + minutes * MINUTE_MS) };
  const overlaps = days
    .flatMap((d) => d.timed)
    .filter(
      (i) =>
        i.kind === "event" &&
        i.busy &&
        i.timing.kind === "timed" &&
        rangesOverlap(slot, { start: i.timing.start, end: i.timing.end }),
    )
    .map((i) => ({ title: i.title }));
  return { kind: "slot", ...slot, overlaps };
}
