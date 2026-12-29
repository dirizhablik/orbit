import type { MouseEvent, PointerEvent } from "react";
import { newDraft } from "@/components/editor/draft";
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

/** Not empty time: a control, or a card portaled out of the column (React still bubbles to it). */
const notEmpty = (event: { target: EventTarget; currentTarget: Element }) =>
  !event.currentTarget.contains(event.target as Node) ||
  (event.target as Element).closest(NOT_EMPTY) !== null;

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
  const { open, createAt, close, closeForDrag, zone } = useEditor();
  return (date: LocalDate) => ({
    "data-day": date,
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (notEmpty(event)) return;
      const column = event.currentTarget;
      const minuteOf = (at: Point) =>
        minuteAtY(at.clientY - column.getBoundingClientRect().top, timelineStart, pxPerMinute);
      const from = minuteOf(event);
      let range = createRange(from, from, timelineStart);
      const showRange = () => {
        const label = `${clockOfMinute(range.start, timeFormat)} to ${clockOfMinute(range.end, timeFormat)}`;
        store.set({ date, ...range, label });
      };
      const show = (at: Point) => {
        range = createRange(from, minuteOf(at), timelineStart);
        showRange();
      };
      gesture.begin(event, {
        onStart(at, pointerType) {
          if (!closeForDrag()) return false;
          if (pointerType !== "touch") return show(at);
          // A touch hold shows the 1-hour event a release in place makes (as a click would).
          const draft = newDraft(date, from, zone);
          range = {
            start: draft.startMinute,
            end: draft.endDate === date ? draft.endMinute : 1440,
          };
          showRange();
        },
        onMove: show,
        // The range the ghost last showed, not one re-read from the release point.
        onDrop() {
          store.set(null);
          createAt(date, range.start, column, range.end);
        },
        onCancel: () => store.set(null),
        // The range the hold showed, not one re-read from where the finger lifted.
        onHoldRelease() {
          store.set(null);
          createAt(date, range.start, column, range.end);
        },
      });
    },
    // The card's own click-outside close comes after this (Radix defers it to the document's click).
    onClick: (event: MouseEvent<HTMLElement>) => {
      if (notEmpty(event)) return;
      if (open || gesture.lastPointerType() === "touch") return close();
      const top = event.currentTarget.getBoundingClientRect().top;
      createAt(date, slotAt(event.clientY - top, timelineStart, pxPerMinute), event.currentTarget);
    },
  });
}
