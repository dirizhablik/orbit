"use client";

import Link from "next/link";
import { useState } from "react";
import { NO_AREA_COLOR } from "@/components/calendar/color";
import type { TimeFormat } from "@/components/calendar/format";
import { useTaskList } from "@/components/editor/editor-provider";
import type { LifeArea } from "@/modules/life-areas/domain";
import type { Instant, TimeZoneId } from "@/modules/shared/domain";
import { taskAreaId, taskLength, type Task } from "@/modules/tasks/domain";
import { lengthText } from "./format";
import { TaskCard } from "./task-card";
import { Grip } from "./task-row";
import { schedulable, useListDrag } from "./use-list-drag";

const CHIPS = 6; // past these, "+N more" opens the Inbox

/** Week's tray: a chip per task that needs a time, to drag onto a day; a click opens the task. */
export function InboxTray({
  tasks,
  asOf,
  now,
  zone,
  timeFormat,
  areas,
}: {
  tasks: readonly Task[];
  /** When the server read `tasks` (loadTaskList): saves up to then are in it. */
  asOf: number;
  now: Instant;
  zone: TimeZoneId;
  timeFormat: TimeFormat;
  areas: readonly LifeArea[];
}) {
  const drag = useListDrag(now, timeFormat);
  const list = useTaskList(tasks, asOf);
  const [open, setOpen] = useState<Task | null>(null);

  return (
    <div className="flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
      {list.length === 0 ? (
        <span>Everything in your Inbox has a time.</span>
      ) : (
        <>
          <span>Needs a time, drag onto a day:</span>
          {list.slice(0, CHIPS).map((task) => {
            const areaId = taskAreaId(task, null, areas);
            const color = areas.find((a) => a.id === areaId)?.color ?? NO_AREA_COLOR;
            const length = lengthText(taskLength(task));
            return (
              <button
                key={task.id}
                type="button"
                aria-label={`${task.title}, ${length}`}
                onClick={() => setOpen(task)}
                onPointerDown={(event) => drag(event, schedulable(task, areaId, now), color)}
                className="inline-flex max-w-full cursor-grab items-center gap-2 rounded-full border bg-card px-3 py-[5px] text-foreground outline-none select-none [-webkit-touch-callout:none] hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Grip className="h-2.5" />
                <span
                  aria-hidden="true"
                  className="size-2 flex-none rounded-full"
                  style={{ background: color }}
                />
                <span className="truncate">{task.title}</span>
                <span className="text-muted-foreground tabular-nums">{length}</span>
              </button>
            );
          })}
          {list.length > CHIPS && (
            <Link href="/inbox" className="font-medium text-foreground hover:underline">
              +{list.length - CHIPS} more
            </Link>
          )}
        </>
      )}
      {open && <TaskCard task={open} areas={areas} zone={zone} onClose={() => setOpen(null)} />}
    </div>
  );
}
