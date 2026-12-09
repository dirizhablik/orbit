"use client";

import { useId, useState } from "react";
import type { TimeFormat } from "@/components/calendar/format";
import { useEditor, useTaskList } from "@/components/editor/editor-provider";
import type { LifeArea } from "@/modules/life-areas/domain";
import type { Instant, TaskId, TimeZoneId } from "@/modules/shared/domain";
import { taskAreaId, type Task } from "@/modules/tasks/domain";
import { whenText } from "./format";
import { TaskCard } from "./task-card";
import { TaskRow } from "./task-row";
import { schedulable, useListDrag } from "./use-list-drag";

/** Today's "Not scheduled yet": the Inbox's tasks, each with a grip and Schedule for its slot. */
export function NotScheduledList({
  tasks,
  slots,
  asOf,
  now,
  zone,
  timeFormat,
  areas,
}: {
  tasks: readonly Task[];
  slots: Readonly<Record<TaskId, Instant | null>>;
  /** When the server read `tasks` (loadTaskList): saves up to then are in it. */
  asOf: number;
  now: Instant;
  zone: TimeZoneId;
  timeFormat: TimeFormat;
  areas: readonly LifeArea[];
}) {
  const { schedule } = useEditor();
  const drag = useListDrag(now, timeFormat);
  const list = useTaskList(tasks, asOf);
  const [open, setOpen] = useState<Task | null>(null);
  const headingId = useId();

  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} className="text-[13px] font-semibold text-muted-foreground">
        Not scheduled yet
      </h2>
      <p className="mb-1.5 text-[13px] text-muted-foreground">
        Drag into a free slot, or press Schedule to take the first one that fits.
      </p>
      {list.length === 0 ? (
        <p className="px-1 py-2.5 text-sm text-muted-foreground">Everything has a time.</p>
      ) : (
        <ul>
          {list.map((task) => {
            const slot = slots[task.id] ?? null;
            const s = schedulable(task, taskAreaId(task, null, areas), now);
            return (
              <TaskRow
                key={task.id}
                task={task}
                now={now}
                zone={zone}
                timeFormat={timeFormat}
                areas={areas}
                onOpen={setOpen}
                onDrag={(event, color) => drag(event, s, color)}
                className="grid-cols-[10px_18px_minmax(0,1fr)_auto]"
              >
                {slot ? (
                  <button
                    type="button"
                    onClick={() =>
                      schedule(
                        s.task,
                        slot,
                        `Scheduled: ${task.title}, ${whenText(slot, now, zone, timeFormat)}`,
                        s.replaces,
                      )
                    }
                    className="rounded-md border bg-card px-2.5 py-1 text-[13px] font-medium outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    Schedule
                  </button>
                ) : (
                  <span />
                )}
              </TaskRow>
            );
          })}
        </ul>
      )}
      {open && <TaskCard task={open} areas={areas} zone={zone} onClose={() => setOpen(null)} />}
    </section>
  );
}
