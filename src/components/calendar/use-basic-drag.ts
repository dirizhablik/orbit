"use client";

import type { PointerEvent } from "react";
import type { LocalDate } from "@/modules/shared/domain";
import { useEditor } from "@/components/editor/editor-provider";
import { minuteAtY, movedStart } from "./drag-geometry";
import type { DragStore } from "./drag-ghost";
import type { Point, useDragGesture } from "./use-drag-gesture";

/** The prototype's `.blk.auto` edge: quiet gray, no area. */
export const MEAL_EDGE = "#c4c7cc";

/** What a drag moves: a meal, or a night's piece on this day (`length` as drawn). */
export type BasicMove = {
  key: string;
  title: string;
  /** Its drawn start and length, in minutes of the day. */
  from: number;
  length: number;
  /** The latest start; a meal or morning piece defaults to ending at midnight. */
  latest?: number;
  /** The ghost's time text for a start of `minute`. */
  label(minute: number): string;
  save(minute: number): void;
};

/**
 * Moves a meal or a night (mouse drag, or touch hold and drag) on the 15-minute grid. The block
 * dims while its lifted copy shows the new time; the drop saves it, drawn at once, with Undo.
 */
export function useBasicDrag(
  date: LocalDate,
  timelineStart: number,
  pxPerMinute: number,
  gesture: ReturnType<typeof useDragGesture>,
  store: DragStore,
  onStart: () => void,
) {
  const { closeForDrag } = useEditor();
  return (event: PointerEvent<HTMLElement>, move: BasicMove) => {
    const column = event.currentTarget.closest<HTMLElement>("[data-day]");
    if (!column) return;
    const minuteIn = (at: Point) =>
      minuteAtY(at.clientY - column.getBoundingClientRect().top, timelineStart, pxPerMinute);
    const press = minuteIn(event);
    let minute = move.from;
    let touch = false;
    const show = (at: Point) => {
      minute = Math.min(
        movedStart(minuteIn(at), press, move.from, timelineStart),
        move.latest ?? 1440 - move.length,
      );
      store.set({
        date,
        start: minute,
        end: minute + move.length,
        label: move.label(minute),
        lift: { key: move.key, title: move.title, color: MEAL_EDGE, touch },
      });
    };
    const putBack = () => store.set(null);
    gesture.begin(event, {
      onStart(at, pointerType) {
        touch = pointerType === "touch";
        if (!closeForDrag()) return false;
        onStart();
        return show(at);
      },
      onMove: show,
      onDrop() {
        const ghost = document.querySelector("[data-drag-ghost]");
        putBack();
        if (minute === move.from) return;
        if (ghost) store.drop = { key: move.key, rect: ghost.getBoundingClientRect() };
        move.save(minute);
      },
      onCancel: putBack,
      onHoldRelease: putBack,
    });
  };
}
