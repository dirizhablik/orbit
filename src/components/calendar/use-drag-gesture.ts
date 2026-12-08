"use client";

import { type PointerEvent as ReactPointerEvent, type RefObject, useEffect, useRef } from "react";

export interface Point {
  clientX: number;
  clientY: number;
}

export interface DragHandlers {
  /** Mouse: moved 5 px. Touch: the hold completed (before any move). */
  onStart(at: Point, pointerType: string): void;
  /** Every pointer move after start, and again after each auto-scroll step with the last point. */
  onMove(at: Point): void;
  onDrop(at: Point): void;
  /** Escape or pointercancel after start. */
  onCancel(): void;
  /** Touch only: a completed hold released without moving. */
  onHoldRelease?(at: Point): void;
}

const MOUSE_START_PX = 5;
const HOLD_MS = 500;
const HOLD_SLOP_PX = 10;
const EDGE_PX = 40;
const MAX_SCROLL_STEP = 12;

const prevent = (e: Event) => e.preventDefault();
const pointOf = (e: { clientX: number; clientY: number }): Point => ({
  clientX: e.clientX,
  clientY: e.clientY,
});

/** Swallows the click the browser sends after a drag; gives up after one task if none comes. */
function swallowNextClick() {
  const swallow = (e: MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    off();
  };
  const off = () => {
    window.removeEventListener("click", swallow, true);
    clearTimeout(timer);
  };
  window.addEventListener("click", swallow, true);
  const timer = setTimeout(off, 0);
}

/**
 * One pointer gesture for every calendar drag. Mouse (and pen) starts after 5 px; touch starts after
 * a 500 ms hold, and a finger that moves first is a scroll, so nothing is prevented before the hold.
 */
export function useDragGesture(scroller: RefObject<HTMLElement | null>) {
  const end = useRef<(() => void) | null>(null);
  const lastType = useRef<string | null>(null);

  useEffect(() => () => end.current?.(), []);

  function begin(event: ReactPointerEvent, handlers: DragHandlers) {
    if (end.current) return;
    const touch = event.pointerType === "touch";
    if (!touch && event.button !== 0) return;
    lastType.current = event.pointerType;

    const id = event.pointerId;
    const origin = pointOf(event);
    let last = origin;
    let started = false;
    let cancelled = false;
    // A hold counts as released "without moving" while the finger stays within the slop.
    let wandered = false;
    let frame = 0;
    const hold = touch ? setTimeout(start, HOLD_MS) : undefined;

    function start() {
      started = true;
      document.body.classList.add("caldrag");
      document.addEventListener("touchmove", prevent, { passive: false });
      document.addEventListener("contextmenu", prevent);
      handlers.onStart(last, event.pointerType);
      frame = requestAnimationFrame(autoScroll);
    }

    function stopDragging() {
      document.body.classList.remove("caldrag");
      document.removeEventListener("touchmove", prevent);
      document.removeEventListener("contextmenu", prevent);
      cancelAnimationFrame(frame);
    }

    function autoScroll() {
      const el = scroller.current;
      if (el) {
        const rect = el.getBoundingClientRect();
        const fromTop = Math.max(0, last.clientY - rect.top);
        const fromBottom = Math.max(0, rect.bottom - last.clientY);
        const step = (d: number) =>
          Math.max(1, Math.round((MAX_SCROLL_STEP * (EDGE_PX - d)) / EDGE_PX));
        const before = el.scrollTop;
        if (fromTop < EDGE_PX) el.scrollTop -= step(fromTop);
        else if (fromBottom < EDGE_PX) el.scrollTop += step(fromBottom);
        if (el.scrollTop !== before) handlers.onMove(last);
      }
      frame = requestAnimationFrame(autoScroll);
    }

    function finish() {
      clearTimeout(hold);
      if (started && !cancelled) stopDragging();
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
      window.removeEventListener("keydown", onKeyDown);
      end.current = null;
    }

    // Puts the drag back at once; the gesture still waits for its pointerup to swallow the click.
    function cancel() {
      cancelled = true;
      stopDragging();
      handlers.onCancel();
    }

    function onPointerMove(e: PointerEvent) {
      if (e.pointerId !== id || cancelled) return;
      last = pointOf(e);
      const distance = Math.hypot(last.clientX - origin.clientX, last.clientY - origin.clientY);
      if (distance > HOLD_SLOP_PX) wandered = true;
      if (started) handlers.onMove(last);
      else if (touch) {
        if (wandered) finish();
      } else if (distance >= MOUSE_START_PX) start();
    }

    function onPointerUp(e: PointerEvent) {
      if (e.pointerId !== id) return;
      finish();
      if (!started) return;
      swallowNextClick();
      if (cancelled) return;
      if (touch && !wandered) handlers.onHoldRelease?.(pointOf(e));
      else handlers.onDrop(pointOf(e));
    }

    function onPointerCancel(e: PointerEvent) {
      if (e.pointerId !== id) return;
      if (started && !cancelled) {
        cancel();
        swallowNextClick();
      }
      finish();
    }

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && started && !cancelled) cancel();
    }

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
    window.addEventListener("keydown", onKeyDown);
    end.current = finish;
  }

  return {
    begin,
    /** The pointerType of the last pointerdown that began a gesture, for click handlers. */
    lastPointerType: () => lastType.current,
  };
}
