"use client";

import { useId, useState } from "react";
import type { CalendarItem } from "@/modules/events/domain";
import { useEditor } from "@/components/editor/editor-provider";
import { whenText } from "@/components/tasks/format";
import { TaskCard } from "@/components/tasks/task-card";
import { Grip, onRowAction } from "@/components/tasks/task-row";
import { schedulable, useListDrag } from "@/components/tasks/use-list-drag";
import { cn } from "@/lib/utils";
import type { LifeArea } from "@/modules/life-areas/domain";
import type { Instant, TaskId, TimeZoneId } from "@/modules/shared/domain";
import type { Task } from "@/modules/tasks/domain";
import { itemColor } from "./color";
import { formatClock, type TimeFormat } from "./format";

const weekday = (date: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short" }).format(Date.parse(date));

/**
 * "Due from Canvas": each item with its check circle, area dot, and "Overdue" in red or when it's
 * due. Until it has a work block ahead, a grip and Schedule (for its slot) block time for it; then
 * it reads "Working on it Thu 3pm". A click opens its task card.
 */
export function DueList({
  items,
  tasks,
  slots,
  now,
  areas,
  areaColors,
  zone,
  timeFormat,
}: {
  items: readonly CalendarItem[];
  /** The open Canvas tasks behind the items. */
  tasks: readonly Task[];
  slots: Readonly<Record<TaskId, Instant | null>>;
  now: Instant;
  areas: readonly LifeArea[];
  areaColors: ReadonlyMap<string, string>;
  zone: TimeZoneId;
  timeFormat: TimeFormat;
}) {
  const { select, schedule, taskOp } = useEditor();
  const drag = useListDrag(now, timeFormat);
  const [open, setOpen] = useState<Task | null>(null);
  const headingId = useId();
  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} className="mb-2.5 text-[13px] font-semibold text-muted-foreground">
        Due from Canvas
      </h2>
      {items.length === 0 ? (
        <p className="px-1 py-2.5 text-sm text-muted-foreground">Nothing due.</p>
      ) : (
        <ul>
          {items.map((item) => {
            const t = item.timing;
            if (t.kind !== "due") return null;
            const when = t.at
              ? `${weekday(t.date)} ${formatClock(t.at, zone, timeFormat)}`
              : weekday(t.date);
            const color = itemColor(item, areaColors);
            const link = item.task;
            const task = link && tasks.find((x) => x.id === link.id);
            const needsTime = link !== null && (link.blockStart === null || link.missed);
            const s = task && needsTime ? schedulable(task, item.lifeAreaId, now) : null;
            const slot = s && (slots[s.task.id] ?? null);
            const note =
              link?.blockStart &&
              `${needsTime ? "Was planned" : "Working on it"} ${whenText(link.blockStart, now, zone, timeFormat)}`;
            // The card shows the area the row resolved (its calendar's default included).
            const openRow = (from: HTMLElement) =>
              task ? setOpen({ ...task, lifeAreaId: item.lifeAreaId }) : select(item, from);
            return (
              <li
                key={item.key}
                onClick={(e) => {
                  if (!(e.target as HTMLElement).closest("button")) openRow(e.currentTarget);
                }}
                onPointerDown={s ? (e) => !onRowAction(e) && drag(e, s, color) : undefined}
                className={cn(
                  "grid cursor-pointer grid-cols-[10px_18px_minmax(0,1fr)_auto] items-center gap-2.5 rounded border-b px-1.5 py-2.5 text-sm hover:bg-muted",
                  s && "select-none [-webkit-touch-callout:none]",
                )}
              >
                {s ? <Grip label={`Drag ${item.title} onto the calendar`} /> : <span />}
                {link ? (
                  <button
                    type="button"
                    aria-label={`Done: ${item.title}`}
                    onClick={() =>
                      taskOp(
                        "setTaskDone",
                        { taskId: link.id, done: true },
                        link.id,
                        `Done: ${item.title}`,
                      )
                    }
                    className="size-[18px] rounded-full border-[1.5px] border-muted-foreground/50 outline-none hover:border-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  />
                ) : (
                  <span />
                )}
                <div className="min-w-0">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      aria-hidden="true"
                      className="size-2 flex-none rounded-full"
                      style={{ background: color }}
                    />
                    <button
                      type="button"
                      data-title
                      onClick={(e) => openRow(e.currentTarget)}
                      className="min-w-0 truncate rounded text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {item.title}
                    </button>
                  </div>
                  {note && (
                    <p className="pl-[18px] text-[13px] text-muted-foreground tabular-nums">
                      {note}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2.5">
                  {item.overdue ? (
                    <span className="font-semibold text-destructive">Overdue</span>
                  ) : (
                    <span className="whitespace-nowrap text-muted-foreground tabular-nums">
                      {when}
                    </span>
                  )}
                  {s && slot && (
                    <button
                      type="button"
                      onClick={() =>
                        schedule(
                          s.task,
                          slot,
                          `Scheduled: ${item.title}, ${whenText(slot, now, zone, timeFormat)}`,
                          s.replaces,
                        )
                      }
                      className="rounded-md border bg-card px-2.5 py-1 text-[13px] font-medium outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      Schedule
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {open && <TaskCard task={open} areas={areas} zone={zone} onClose={() => setOpen(null)} />}
    </section>
  );
}
