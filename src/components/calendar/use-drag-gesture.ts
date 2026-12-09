"use client";

import { type PointerEvent as ReactPointerEvent, type RefObject, useEffect, useRef } from "react";

export interface Point {
  clientX: number;
  clientY: number;
}

export interface DragHandlers {
  /** Mouse: moved 5 px. Touch: the hold completed (before any move). `false` abandons the gesture. */
  onStart(at: Point, pointerType: string): void | false;
  /** Every pointer move after start, and again after each auto-scroll step with the last point. */
  onMove(at: Point): void;
  onDrop(at: Point): void;
  /** Escape or pointercancel after start. */
  onCancel(): void;
  /** Touch only: a completed hold released without moving. */
  onHoldRelease?(at: Point): void;
  /** False holds auto-scroll back: a drag begun outside the scroller waits until it's over a column. */
  canAutoScroll?(): boolean;
}

const MOUSE_START_PX = 5;
const HOLD_MS = 500;
const HOLD_SLOP_PX = 10;
const EDGE_PX = 40;
const MAX_SCROLL_STEP = 12;
// A touch's synthesized click can come tasks after pointerup; a mouse click comes in the same task.
const TOUCH_SWALLOW_MS = 600;

const prevent = (e: Event) => e.preventDefault();
const pointOf = (e: { clientX: number; clientY: number }): Point => ({
  clientX: e.clientX,
  clientY: e.clientY,
});

/**
 * Swallows the click the browser sends after a drag. Mouse: gives up after one task.
 * Touch: gives up after 600 ms or at the next pointerdown, whichever comes first.
 */
function swallowNextClick(touch: boolean) {
  const swallow = (e: MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    off();
  };
  const off = () => {
    window.removeEventListener("click", swallow, true);
    window.removeEventListener("pointerdown", off, true);
    clearTimeout(timer);
  };
  window.addEventListener("click", swallow, true);
  if (touch) window.addEventListener("pointerdown", off, true);
  const timer = setTimeout(off, touch ? TOUCH_SWALLOW_MS : 0);
}

/**
 * One pointer gesture for every calendar drag. Mouse (and pen) starts after 5 px; touch starts after
 * a 500 ms hold, and a finger that moves first is a scroll, so nothing is prevented before the hold.
 */
export function useDragGesture(scroller: RefObject<HTMLElement | null>) {
  const end = useRef<(() => void) | null>(null);
  const lastType = useRef<string | null>(null);
  const dragging = useRef(false);

  useEffect(() => () => end.current?.(), []);

  // iOS decides at touchstart whether a non-passive handler can stop the scroll, so one must already
  // be on the scroller; the document listener added at start covers a target that left the scroller.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const lock = (e: TouchEvent) => {
      if (dragging.current) e.preventDefault();
    };
    el.addEventListener("touchmove", lock, { passive: false });
    return () => el.removeEventListener("touchmove", lock);
  }, [scroller]);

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
    // Touch: keeps Android's own long press (about 400 ms) from opening a menu or selection before
    // the hold completes. It doesn't stop scrolling, so a swipe still scrolls.
    if (touch) document.addEventListener("contextmenu", prevent);
    // Touch moves count only once the finger leaves the slop, so the lift never shows a time a hold
    // release wouldn't keep.
    const moving = () => !touch || wandered;

    function start() {
      // Abandoned before anything shows: no drag, no drop, and the click goes through as usual.
      if (handlers.onStart(last, event.pointerType) === false) return finish();
      started = true;
      dragging.current = true;
      document.body.classList.add("caldrag");
      document.addEventListener("touchmove", prevent, { passive: false });
      document.addEventListener("contextmenu", prevent);
      frame = requestAnimationFrame(autoScroll);
    }

    function stopDragging() {
      dragging.current = false;
      document.body.classList.remove("caldrag");
      document.removeEventListener("touchmove", prevent);
      cancelAnimationFrame(frame);
    }

    function autoScroll() {
      const el = scroller.current;
      if (el && moving() && (handlers.canAutoScroll?.() ?? true)) {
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
      document.removeEventListener("contextmenu", prevent);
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
      // The button is up but no pointerup came (a Mac ctrl-click's menu takes it): end here and drop
      // nothing, or it would drag with no button held until some later click dropped it.
      if (!touch && (e.buttons & 1) === 0) {
        if (started) cancel();
        return finish();
      }
      last = pointOf(e);
      const distance = Math.hypot(last.clientX - origin.clientX, last.clientY - origin.clientY);
      if (distance > HOLD_SLOP_PX) wandered = true;
      if (started) {
        if (moving()) handlers.onMove(last);
      } else if (touch) {
        if (wandered) finish();
      } else if (distance >= MOUSE_START_PX) start();
    }

    function onPointerUp(e: PointerEvent) {
      if (e.pointerId !== id) return;
      finish();
      if (!started) return;
      swallowNextClick(touch);
      if (cancelled) return;
      if (touch && !wandered) handlers.onHoldRelease?.(pointOf(e));
      else handlers.onDrop(pointOf(e));
    }

    function onPointerCancel(e: PointerEvent) {
      if (e.pointerId !== id) return;
      if (started && !cancelled) {
        cancel();
        swallowNextClick(touch);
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
