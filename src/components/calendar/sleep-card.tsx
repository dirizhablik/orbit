"use client";

import { Popover } from "radix-ui";
import type { SleepBasic } from "@/modules/basics/domain";
import type { TimeZoneId } from "@/modules/shared/domain";
import { useEditor } from "@/components/editor/editor-provider";
import { gridTimes, sleepTimes } from "./sleep-times";
import { clockOfMinute, type TimeFormat } from "./format";

const STEPS = Array.from({ length: 96 }, (_, i) => i * 15);
const select =
  "h-8 rounded-md border bg-card px-2 text-sm tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring";

/**
 * The card a tapped night opens, beside it: Bed and Wake on the 15-minute grid, and "Back to
 * Orbit's time" once the student has changed it. Each change saves through the editor with Undo;
 * the card stays open so both times can be set.
 */
export function SleepCard({
  sleep,
  zone,
  timeFormat,
  from,
  onClose,
}: {
  sleep: SleepBasic;
  zone: TimeZoneId;
  timeFormat: TimeFormat;
  from: HTMLElement;
  onClose(): void;
}) {
  const editor = useEditor();
  const { bed, wake } = gridTimes(sleepTimes(sleep, zone));
  const input = { night: sleep.night };
  const clock = (m: number) => clockOfMinute(m, timeFormat);
  // No trigger to restore focus to: the sleep block gets it back.
  const close = () => {
    onClose();
    from.focus();
  };
  const time = (label: "Bed" | "Wake", value: number, other: number) => (
    <label className="flex items-center gap-2 text-[13px] text-muted-foreground">
      {label}
      <select
        value={value}
        onChange={(e) => {
          const m = Number(e.target.value);
          const next = label === "Bed" ? { bed: m, wake } : { bed, wake: m };
          editor.sleep({ action: "move", ...next }, input, `${label} moved to ${clock(m)}`);
        }}
        className={select}
      >
        {STEPS.map((m) => (
          // A night can't end when it starts.
          <option key={m} value={m} disabled={m === other}>
            {clock(m)}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <Popover.Root open>
      <Popover.Anchor virtualRef={{ current: from }} />
      <Popover.Portal>
        <Popover.Content
          side="right"
          align="start"
          sideOffset={8}
          collisionPadding={12}
          aria-label="Sleep"
          onEscapeKeyDown={close}
          onInteractOutside={onClose}
          className="z-40 flex flex-wrap items-center gap-3 rounded-[10px] border bg-card p-3 shadow-[0_12px_32px_rgba(26,29,36,.14)] outline-none"
        >
          {time("Bed", bed, wake)}
          {time("Wake", wake, bed)}
          {sleep.pinned && (
            <button
              type="button"
              className="rounded-md border px-2.5 py-1 text-sm font-medium hover:bg-muted"
              onClick={() => {
                close();
                editor.sleep({ action: "reset" }, input, "Sleep back to Orbit's time");
              }}
            >
              Back to Orbit&apos;s time
            </button>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
