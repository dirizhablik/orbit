import type { ReactNode } from "react";
import { clockOfMinute, formatClock, type TimeFormat } from "@/components/calendar/format";
import { dateLabel, dueText, lengthText } from "@/components/tasks/format";
import type { LifeArea } from "@/modules/life-areas/domain";
import { localDateAt, type Instant, type TimeZoneId } from "@/modules/shared/domain";
import type { AddPlan } from "@/modules/tasks/application/add-from-bar";
import type { AddDraft } from "@/modules/tasks/domain";

const INBOX = "Goes to your Inbox. Add a day or a time to schedule it.";
const REFUSED = {
  past: "That time has passed. Enter puts it in your Inbox.",
  midnight: "That runs past midnight. Enter puts it in your Inbox.",
};

/** What Enter will do with the draft; null while its day's placement is still on its way. */
function hintOf(draft: AddDraft, plan: AddPlan | null): string | null {
  if (draft.day === null || plan?.kind === "inbox") return INBOX;
  if (plan === null) return null;
  if (plan.kind === "slot") {
    if (plan.overlaps.length > 0)
      return `Overlaps ${plan.overlaps.map((o) => o.title).join(", ")}. Enter schedules it anyway`;
    return `${draft.minute === null ? "First free time. " : ""}Enter to schedule`;
  }
  if (plan.kind === "full")
    return `No free ${lengthText(draft.minutes)} that day. Enter puts it in your Inbox.`;
  return REFUSED[plan.kind];
}

const HINT = "ml-1 text-muted-foreground";

const Chip = ({ children }: { children: ReactNode }) => (
  <span className="inline-flex items-center gap-1.5 rounded-full bg-background px-2.5 py-[3px]">
    {children}
  </span>
);

/** The add bar's strip: what was read, then what Enter will do (prototype `.parse`). */
export function AddPreview({
  draft,
  plan,
  now,
  zone,
  areas,
  timeFormat,
}: {
  draft: AddDraft;
  /** The placement answer for this draft's text; null without one. */
  plan: AddPlan | null;
  now: Instant;
  zone: TimeZoneId;
  areas: readonly LifeArea[];
  timeFormat: TimeFormat;
}) {
  if (draft.question) return <span className={HINT}>Enter asks Orbit</span>;
  const area = areas.find((a) => a.id === draft.lifeAreaId);
  const { day, minute, minutes } = draft;
  const times =
    plan?.kind === "slot"
      ? [formatClock(plan.start, zone, timeFormat), formatClock(plan.end, zone, timeFormat)]
      : minute !== null
        ? [clockOfMinute(minute, timeFormat), clockOfMinute(minute + minutes, timeFormat)]
        : null;
  const due = dueText(draft, now, zone);
  const hint = hintOf(draft, plan);
  return (
    <>
      {area && (
        <Chip>
          <span
            aria-hidden="true"
            className="size-2 flex-none rounded-full"
            style={{ background: area.color }}
          />
          {area.name}
        </Chip>
      )}
      {day && <Chip>{dateLabel(day, localDateAt(Date.parse(now), zone))}</Chip>}
      {times && (
        <Chip>
          <span className="tabular-nums">{`${times[0]} to ${times[1]}`}</span>
        </Chip>
      )}
      <Chip>{lengthText(minutes)}</Chip>
      {due && <Chip>{due}</Chip>}
      {hint && <span className={HINT}>{hint}</span>}
    </>
  );
}
