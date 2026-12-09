"use client";

import type { PointerEvent, ReactNode } from "react";
import { NO_AREA_COLOR } from "@/components/calendar/color";
import type { TimeFormat } from "@/components/calendar/format";
import { useEditor } from "@/components/editor/editor-provider";
import { cn } from "@/lib/utils";
import type { LifeArea } from "@/modules/life-areas/domain";
import type { Instant, TimeZoneId } from "@/modules/shared/domain";
import { missedStart, taskAreaId, taskLength, type Task } from "@/modules/tasks/domain";
import { dueText, lengthText, whenText } from "./format";

/** The dotted handle of a row or chip that drags onto the timeline. */
export function Grip({ label, className }: { label?: string; className?: string }) {
  return (
    <span
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
      className={cn(
        "h-[15px] w-2.5 flex-none cursor-grab touch-none bg-[radial-gradient(circle,var(--faint)_1.2px,transparent_1.5px)] bg-[length:5px_5px]",
        className,
      )}
    />
  );
}

/** A press on a row's check circle or Schedule: a click, never a drag. The title still drags. */
export const onRowAction = (e: PointerEvent<HTMLElement>) =>
  (e.target as HTMLElement).closest("button:not([data-title])") !== null;

/**
 * One task in a list: check circle, area dot, title, length, due and missed notes, then `children`
 * (the list's own slot and buttons). A click anywhere but another button opens the task. Given
 * `onDrag`, a grip comes first and a press on the row starts a drag onto the timeline.
 */
export function TaskRow({
  task,
  now,
  zone,
  timeFormat,
  areas,
  onOpen,
  className,
  onDrag,
  children,
}: {
  task: Task;
  now: Instant;
  zone: TimeZoneId;
  timeFormat: TimeFormat;
  areas: readonly LifeArea[];
  onOpen(task: Task, from: HTMLElement): void;
  className?: string;
  onDrag?(event: PointerEvent<HTMLElement>, color: string): void;
  children?: ReactNode;
}) {
  const { taskOp } = useEditor();
  const areaId = taskAreaId(task, null, areas);
  const color = areas.find((a) => a.id === areaId)?.color ?? NO_AREA_COLOR;
  const due = dueText(task, now, zone);
  const missed = missedStart(task, now);
  return (
    <li
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest("button")) onOpen(task, e.currentTarget);
      }}
      onPointerDown={onDrag && ((e) => !onRowAction(e) && onDrag(e, color))}
      className={cn(
        "grid cursor-pointer items-center gap-2.5 rounded border-b px-1.5 py-[11px] hover:bg-muted",
        onDrag && "select-none [-webkit-touch-callout:none]",
        className,
      )}
    >
      {onDrag && <Grip label={`Drag ${task.title} onto the calendar`} />}
      <button
        type="button"
        aria-label={`Done: ${task.title}`}
        onClick={() =>
          taskOp("setTaskDone", { taskId: task.id, done: true }, task.id, `Done: ${task.title}`)
        }
        className="size-[18px] rounded-full border-[1.5px] border-muted-foreground/50 outline-none hover:border-foreground focus-visible:ring-2 focus-visible:ring-ring"
      />
      <div className="min-w-0">
        <div className="flex min-w-0 items-center gap-2.5 text-sm">
          <span
            aria-hidden="true"
            className="size-2 flex-none rounded-full"
            style={{ background: color }}
          />
          <button
            type="button"
            data-title
            onClick={(e) => onOpen(task, e.currentTarget)}
            className="min-w-0 truncate rounded text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {task.title}
          </button>
          <span className="flex-none text-[13px] text-muted-foreground tabular-nums">
            {lengthText(taskLength(task))}
          </span>
          {due && (
            <span
              className={cn(
                "flex-none text-[13px] whitespace-nowrap",
                due === "Overdue" ? "font-semibold text-destructive" : "text-muted-foreground",
              )}
            >
              {due}
            </span>
          )}
        </div>
        {missed && (
          <p className="pl-[18px] text-[13px] text-muted-foreground tabular-nums">
            Was planned {whenText(missed, now, zone, timeFormat)}
          </p>
        )}
      </div>
      {children}
    </li>
  );
}
