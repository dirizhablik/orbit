"use client";

import { useState } from "react";
import type { TimeFormat } from "@/components/calendar/format";
import { useEditor, useEditorContext, useTaskList } from "@/components/editor/editor-provider";
import type { LifeArea } from "@/modules/life-areas/domain";
import type { Instant, TaskId, TimeZoneId } from "@/modules/shared/domain";
import { missedStart, taskAreaId, taskLength, type Task } from "@/modules/tasks/domain";
import { whenText } from "./format";
import { TaskCard } from "./task-card";
import { TaskRow } from "./task-row";

/** The Inbox: every task that needs a time, most urgent first, each with a suggested free slot. */
export function InboxList({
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
  useEditorContext(zone, areas);
  const { schedule } = useEditor();
  const list = useTaskList(tasks, asOf);
  const [open, setOpen] = useState<Task | null>(null);

  if (list.length === 0) {
    return (
      <p className="px-1.5 py-2.5 text-sm text-muted-foreground">
        Nothing waiting. Anything you add without a time lands here.
      </p>
    );
  }
  return (
    <>
      <ul className="max-w-[860px]">
        {list.map((task) => {
          const slot = slots[task.id] ?? null;
          const when = slot && whenText(slot, now, zone, timeFormat);
          const block = missedStart(task, now) !== null ? task.block : null;
          return (
            <TaskRow
              key={task.id}
              task={task}
              now={now}
              zone={zone}
              timeFormat={timeFormat}
              areas={areas}
              onOpen={setOpen}
              className="grid-cols-[22px_minmax(0,1fr)_auto_auto]"
            >
              <span className="text-[13px] whitespace-nowrap text-muted-foreground tabular-nums">
                {when ? `Free ${when}` : "No free slot in 2 weeks"}
              </span>
              {slot ? (
                <button
                  type="button"
                  onClick={() =>
                    schedule(
                      {
                        id: task.id,
                        title: task.title,
                        lifeAreaId: taskAreaId(task, null, areas),
                        minutes: taskLength(task),
                      },
                      slot,
                      `Scheduled: ${task.title}, ${when}`,
                      block ? `event:${block.eventId}` : undefined,
                    )
                  }
                  className="rounded-md border bg-card px-2.5 py-1 text-[13px] font-medium outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                >
                  Schedule then
                </button>
              ) : (
                <span />
              )}
            </TaskRow>
          );
        })}
      </ul>
      {open && <TaskCard task={open} areas={areas} zone={zone} onClose={() => setOpen(null)} />}
    </>
  );
}
