"use client";

import { useId, useState } from "react";
import type { dismissNoticeAction, logSuggestionAction } from "@/app/(app)/notice-action";
import type { toggleCheckoffAction } from "@/app/(app)/areas/actions";
import { useEditor } from "@/components/editor/editor-provider";
import { whenText } from "@/components/tasks/format";
import type { SlippingRow } from "@/modules/insights/domain";
import type { LifeArea } from "@/modules/life-areas/domain";
import {
  canonicalInstant,
  type Instant,
  type LocalDate,
  type TimeZoneId,
} from "@/modules/shared/domain";
import { NO_AREA_COLOR } from "./color";
import type { TimeFormat } from "./format";

export interface SlippingActions {
  dismiss: typeof dismissNoticeAction;
  log: typeof logSuggestionAction;
  checkoff: typeof toggleCheckoffAction;
}

const planButton =
  "rounded-md border border-foreground bg-foreground px-2.5 py-1 text-[13px] font-medium text-background active:scale-[.97] disabled:border-border disabled:bg-muted disabled:text-muted-foreground disabled:active:scale-100";

/**
 * "Slipping": habits and people the user hasn't kept up with, most overdue first. Plan books the
 * first free slot (the editor's toast and Undo); a tapped row hides at once and stays hidden.
 */
export function SlippingList({
  rows,
  date,
  now,
  zone,
  timeFormat,
  areas,
  actions,
}: {
  rows: readonly SlippingRow[];
  date: LocalDate;
  now: Instant;
  zone: TimeZoneId;
  timeFormat: TimeFormat;
  areas: readonly LifeArea[];
  actions: SlippingActions;
}) {
  const editor = useEditor();
  const headingId = useId();
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const shown = rows.filter((r) => !hidden.has(r.id));
  if (shown.length === 0) return null;

  const hide = (id: string) => setHidden((prev) => new Set(prev).add(id));
  // Never blocks the tap: a failure is logged on the server, by code only (never a title).
  const log = (row: SlippingRow, outcome: "accepted" | "dismissed") => {
    if (!row.slot) return;
    void actions
      .log({ kind: "habit_slot", areaId: row.areaId, at: row.slot, outcome })
      .catch(() => {});
  };

  function plan(row: SlippingRow) {
    const { slot } = row;
    if (!slot) return;
    editor.addEvent(
      {
        title: row.title,
        timing: {
          kind: "timed",
          start: slot,
          end: canonicalInstant(Date.parse(slot) + row.minutes * 60_000),
        },
        lifeAreaId: row.areaId,
        location: null,
        meetingLink: null,
        notes: null,
        busy: true,
      },
      `Scheduled: ${row.title}, ${whenText(slot, now, zone, timeFormat)}`,
    );
    hide(row.id);
    log(row, "accepted");
  }

  function checkOff(row: SlippingRow) {
    hide(row.id);
    // The id is "slip:habit:<habitId>".
    void actions.checkoff({ habitId: row.id.split(":")[2] }).catch(() => {});
  }

  function dismiss(row: SlippingRow) {
    hide(row.id);
    log(row, "dismissed");
    void actions.dismiss({ id: row.id, date }).catch(() => {});
  }

  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} className="mb-2.5 text-[13px] font-semibold text-muted-foreground">
        Slipping
      </h2>
      <ul>
        {shown.map((row) => (
          <li
            key={row.id}
            className="grid grid-cols-[1fr_auto] gap-x-2 gap-y-0.5 border-b px-0.5 py-2.5 last:border-b-0"
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <span
                aria-hidden="true"
                className="size-2 flex-none rounded-full"
                style={{
                  background: areas.find((a) => a.id === row.areaId)?.color ?? NO_AREA_COLOR,
                }}
              />
              <span className="truncate">{row.title}</span>
            </span>
            <span className="flex items-center gap-2 text-sm text-muted-foreground tabular-nums">
              {row.days === 1 ? "1 day" : `${row.days} days`}
              <button
                type="button"
                aria-label={`Hide ${row.title} for today`}
                className="text-base leading-none hover:text-foreground"
                onClick={() => dismiss(row)}
              >
                ✕
              </button>
            </span>
            <div className="col-span-full mt-0.5">
              {row.checkoffOnly ? (
                <button type="button" className={planButton} onClick={() => checkOff(row)}>
                  Done today
                </button>
              ) : (
                <button
                  type="button"
                  className={planButton}
                  disabled={!row.slot}
                  onClick={() => plan(row)}
                >
                  {row.slot
                    ? `Plan ${whenText(row.slot, now, zone, timeFormat)}`
                    : "No free time this week"}
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
