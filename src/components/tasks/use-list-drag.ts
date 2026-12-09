"use client";

import { createContext, type PointerEvent, type RefObject, useContext } from "react";
import { minuteAtY, snap } from "@/components/calendar/drag-geometry";
import type { DragStore } from "@/components/calendar/drag-ghost";
import { formatClock, type TimeFormat } from "@/components/calendar/format";
import type { Point, useDragGesture } from "@/components/calendar/use-drag-gesture";
import { useEditor } from "@/components/editor/editor-provider";
import { wallTimeToInstant } from "@/modules/events/domain";
import {
  canonicalInstant,
  type Instant,
  type LifeAreaId,
  type LocalDate,
  type TaskId,
} from "@/modules/shared/domain";
import { missedStart, taskLength, type Task } from "@/modules/tasks/domain";
import { whenText } from "./format";

const MINUTE_MS = 60_000;

/** What a view's timeline lends a list drag: its gesture (one drag at a time), ghosts and scale. */
export interface DropTarget {
  gesture: ReturnType<typeof useDragGesture>;
  store: DragStore;
  timelineStart: number;
  pxPerMinute: number;
}

/** Given by Today and Week; their timeline (DayTimeline, WeekGrid) fills it in. */
export const DropTargetContext = createContext<RefObject<DropTarget | null> | null>(null);

/** `Editor.schedule`'s task, and for a missed task the block that scheduling moves. */
export interface Schedulable {
  task: { id: TaskId; title: string; lifeAreaId: LifeAreaId | null; minutes: number };
  replaces: string | undefined;
}

export function schedulable(task: Task, lifeAreaId: LifeAreaId | null, now: Instant): Schedulable {
  const block = missedStart(task, now) !== null ? task.block : null;
  return {
    task: { id: task.id, title: task.title, lifeAreaId, minutes: taskLength(task) },
    replaces: block ? `event:${block.eventId}` : undefined,
  };
}

/**
 * Drags a list row or chip onto the view's timeline with the 3c-2 gesture (mouse after 5 px, touch
 * after a hold). A ghost of the task's length snaps to 15 minutes in the column under the pointer;
 * the drop schedules it at that wall time in the profile zone. Past midnight is refused, and a drop
 * outside every column does nothing.
 */
export function useListDrag(now: Instant, timeFormat: TimeFormat) {
  const target = useContext(DropTargetContext);
  const { schedule, closeForDrag, notify, zone } = useEditor();

  return (event: PointerEvent<HTMLElement>, { task, replaces }: Schedulable, color: string) => {
    const timeline = target?.current;
    if (!timeline) return;
    const { gesture, store, timelineStart, pxPerMinute } = timeline;
    let at: { date: LocalDate; minute: number } | null = null;
    let touch = false;

    const show = (point: Point) => {
      const column = document
        .elementFromPoint?.(point.clientX, point.clientY)
        ?.closest<HTMLElement>("[data-day]");
      if (!column) {
        at = null;
        return store.set(null);
      }
      const date = column.dataset.day as LocalDate;
      const y = point.clientY - column.getBoundingClientRect().top;
      const minute = snap(minuteAtY(y, timelineStart, pxPerMinute));
      at = { date, minute };
      const start = wallTimeToInstant(date, minute, zone);
      const end = canonicalInstant(Date.parse(start) + task.minutes * MINUTE_MS);
      store.set({
        date,
        start: minute,
        end: Math.min(1440, minute + task.minutes),
        label: `${formatClock(start, zone, timeFormat)} to ${formatClock(end, zone, timeFormat)}`,
        // A missed task's old block dims while it's moved, as a 3c-2 move does.
        lift: { key: replaces ?? `task:${task.id}`, title: task.title, color, touch },
      });
    };
    const putBack = () => store.set(null);

    gesture.begin(event, {
      onStart(point, pointerType) {
        touch = pointerType === "touch";
        if (!closeForDrag()) return false;
        return show(point);
      },
      onMove: show,
      onDrop() {
        putBack();
        if (!at) return;
        if (at.minute + task.minutes > 1440) return notify("That runs past midnight.");
        const start = wallTimeToInstant(at.date, at.minute, zone);
        const when = whenText(start, now, zone, timeFormat);
        schedule(task, start, `Scheduled: ${task.title}, ${when}`, replaces);
      },
      onCancel: putBack,
      onHoldRelease: putBack,
      // Rows and chips sit outside the scroller: no scrolling until the pointer reaches a column.
      canAutoScroll: () => at !== null,
    });
  };
}
