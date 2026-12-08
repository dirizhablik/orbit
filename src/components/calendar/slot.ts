import type { MouseEvent, PointerEvent } from "react";
import { useEditor } from "@/components/editor/editor-provider";
import type { LocalDate } from "@/modules/shared/domain";
import { createRange, minuteAtY } from "./drag-geometry";
import type { DragStore } from "./drag-ghost";
import { clockOfMinute, type TimeFormat } from "./format";
import type { Point, useDragGesture } from "./use-drag-gesture";

/** The minute of day under the pointer, never above the first line; `newDraft` rounds and caps it. */
export function slotAt(offsetY: number, timelineStartMinute: number, pxPerMinute = 1): number {
  return timelineStartMinute + Math.max(0, offsetY / pxPerMinute);
}

// Presses on these are theirs, not the empty time's.
const NOT_EMPTY = "button, a, [data-draft-block]";

/**
 * Handlers for a day's column of empty time. Drag (mouse) or hold and drag (touch) to create that
 * range; a touch hold released in place makes the 1-hour event a click makes. A mouse click opens a
 * new event there, or only closes an open editor; a touch tap only closes one, so a tap to scroll
 * or dismiss never creates. Keyboard users create with the "New event" button.
 */
export function useEmptyTime(
  timelineStart: number,
  pxPerMinute: number,
  gesture: ReturnType<typeof useDragGesture>,
  store: DragStore,
  timeFormat: TimeFormat,
) {
  const { open, createAt, close } = useEditor();
  return (date: LocalDate) => ({
    "data-day": date,
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if ((event.target as Element).closest(NOT_EMPTY)) return;
      const column = event.currentTarget;
      const minuteOf = (at: Point) =>
        minuteAtY(at.clientY - column.getBoundingClientRect().top, timelineStart, pxPerMinute);
      const from = minuteOf(event);
      let range = createRange(from, from, timelineStart);
      const show = (at: Point) => {
        range = createRange(from, minuteOf(at), timelineStart);
        const label = `${clockOfMinute(range.start, timeFormat)} to ${clockOfMinute(range.end, timeFormat)}`;
        store.set({ date, ...range, label });
      };
      gesture.begin(event, {
        onStart(at) {
          close();
          show(at);
        },
        onMove: show,
        // The range the ghost last showed, not one re-read from the release point.
        onDrop() {
          store.set(null);
          createAt(date, range.start, column, range.end);
        },
        onCancel: () => store.set(null),
        onHoldRelease(at) {
          store.set(null);
          createAt(date, minuteOf(at), column);
        },
      });
    },
    // The card's own click-outside close comes after this (Radix defers it to the document's click).
    onClick: (event: MouseEvent<HTMLElement>) => {
      if ((event.target as Element).closest(NOT_EMPTY)) return;
      if (open || gesture.lastPointerType() === "touch") return close();
      const top = event.currentTarget.getBoundingClientRect().top;
      createAt(date, slotAt(event.clientY - top, timelineStart, pxPerMinute), event.currentTarget);
    },
  });
}
