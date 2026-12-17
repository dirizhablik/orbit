"use client";

import { formatClock, type TimeFormat } from "@/components/calendar/format";
import { dayLabel } from "@/components/tasks/format";
import type { AssistantAnswer, Mood } from "@/modules/assistant/domain";
import type { Instant, TimeZoneId } from "@/modules/shared/domain";

const MOODS: [Mood, string][] = [
  ["any", "Anything"],
  ["focus", "Focused"],
  ["low", "Low energy"],
  ["social", "Social"],
];

const CHIP =
  "rounded-full border bg-card px-2.5 py-1 text-[12.5px] outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-foreground aria-pressed:bg-foreground aria-pressed:text-background";

/** free_time's picker (prototype `.planner`): the free stretches and the mood; a tap asks again. */
export function FreeTimePicker({
  picker,
  now,
  zone,
  timeFormat,
  onPick,
}: {
  picker: NonNullable<AssistantAnswer["picker"]>;
  now: Instant;
  zone: TimeZoneId;
  timeFormat: TimeFormat;
  onPick(picker: { slotStart: Instant | null; mood: Mood }): void;
}) {
  const { slot, mood, slots } = picker;
  const at = slot ? Date.parse(slot.start) : NaN;
  const clock = (i: Instant) => formatClock(i, zone, timeFormat);
  return (
    <div className="grid gap-3">
      {slots.length > 0 && (
        <Group name="Time">
          {slots.map((s) => (
            <button
              key={s.start}
              type="button"
              aria-pressed={Date.parse(s.start) <= at && at < Date.parse(s.end)}
              onClick={() => onPick({ slotStart: s.start, mood })}
              className={`${CHIP} tabular-nums`}
            >
              {`${dayLabel(s.start, now, zone)} ${clock(s.start)}–${clock(s.end)}`}
            </button>
          ))}
        </Group>
      )}
      <Group name="How you feel">
        {MOODS.map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={value === mood}
            onClick={() => onPick({ slotStart: slot?.start ?? null, mood: value })}
            className={CHIP}
          >
            {label}
          </button>
        ))}
      </Group>
    </div>
  );
}

function Group({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={name} className="grid gap-1.5">
      <span aria-hidden="true" className="text-[12.5px] font-semibold text-muted-foreground">
        {name}
      </span>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  );
}
