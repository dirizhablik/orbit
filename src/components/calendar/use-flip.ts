"use client";

import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";

export interface FlipFrom {
  key: string;
  rect: DOMRect;
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

const MIN_MOVE = 1;

/**
 * After a commit with new `data` (the view's days), blocks (`[data-flip-key]`) whose place in
 * `container` changed slide from the old place to the new one. A commit with the same data measures
 * nothing, and a resize of the container takes the new places without a slide. `from` is where the
 * dropped block was drawn (the ghost); it applies once. No animation on first sight of a key, under
 * reduced motion, or for keys that appear twice. `originY` is the container's top in timeline
 * pixels (the first hour's minute times px a minute), so a new first hour moves no block. A new
 * `scope` (another week or day shown) slides nothing: a night drawn on both sides of the edge has one
 * key, and would fly across the grid.
 */
export function useFlip(
  container: RefObject<HTMLElement | null>,
  from: FlipFrom | null | undefined,
  data: unknown,
  originY = 0,
  scope?: string,
): void {
  const previous = useRef(new Map<string, Box>());
  const shownScope = useRef(scope);
  /** The `originY` of the last commit measured: what the drop's ghost was drawn under. */
  const origin = useRef(originY);
  const usedFrom = useRef<FlipFrom | null>(null);
  const running = useRef(new WeakMap<Element, { animation: Animation; target: Box }>());

  // A resize moves blocks without a commit: take their new places as the ones to slide from. A
  // block mid-slide keeps its target: a commit that moves the first hour resizes the container too.
  useEffect(() => {
    const root = container.current;
    if (!root || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      const rootRect = root.getBoundingClientRect();
      for (const el of root.querySelectorAll<HTMLElement>("[data-flip-key]")) {
        if (running.current.get(el)?.animation.playState === "running") continue;
        const r = el.getBoundingClientRect();
        previous.current.set(el.dataset.flipKey!, {
          x: r.left - rootRect.left,
          y: r.top - rootRect.top + origin.current,
          width: r.width,
          height: r.height,
        });
      }
    });
    observer.observe(root);
    return () => observer.disconnect();
  }, [container]);

  useLayoutEffect(() => {
    const root = container.current;
    if (!root) return;
    const rootRect = root.getBoundingClientRect();
    const relative = (r: DOMRect, under = originY): Box => ({
      x: r.left - rootRect.left,
      y: r.top - rootRect.top + under,
      width: r.width,
      height: r.height,
    });
    const drawnUnder = origin.current;
    origin.current = originY;
    const els = [...root.querySelectorAll<HTMLElement>("[data-flip-key]")];
    const seen = new Map<string, number>();
    els.forEach((el) => seen.set(el.dataset.flipKey!, (seen.get(el.dataset.flipKey!) ?? 0) + 1));
    const fresh = from && from !== usedFrom.current ? from : null;
    usedFrom.current = from ?? usedFrom.current;
    const moved = scope !== shownScope.current;
    shownScope.current = scope;
    const still =
      moved || (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);
    const same = (a: Box, b: Box) =>
      Math.abs(a.x - b.x) < MIN_MOVE &&
      Math.abs(a.y - b.y) < MIN_MOVE &&
      Math.abs(a.width - b.width) < MIN_MOVE &&
      Math.abs(a.height - b.height) < MIN_MOVE;

    const next = new Map<string, Box>();
    for (const el of els) {
      const key = el.dataset.flipKey!;
      if (seen.get(key) !== 1) continue; // shortcut: an overnight block's two segments aren't animated
      let was = fresh?.key === key ? relative(fresh.rect, drawnUnder) : previous.current.get(key);
      // Mid-slide: the rect includes the transform. Read where it looks to be, then take the
      // animation off to measure where it really is.
      const live = running.current.get(el);
      let resume: Animation | null = null;
      if (live?.animation.playState === "running") {
        if (fresh?.key !== key) was = relative(el.getBoundingClientRect());
        const at = live.animation.currentTime;
        live.animation.cancel();
        const box = relative(el.getBoundingClientRect());
        if (same(box, live.target)) {
          // The same destination again (overlay, then server): the slide carries on.
          live.animation.play();
          live.animation.currentTime = at;
          resume = live.animation;
        }
        next.set(key, box);
        if (resume) continue;
        running.current.delete(el);
        if (!was || still || same(was, box)) continue;
        play(el, was, box);
        continue;
      }
      const box = relative(el.getBoundingClientRect());
      next.set(key, box);
      if (!was || still || same(was, box)) continue;
      play(el, was, box);
    }
    previous.current = next;

    function play(el: HTMLElement, was: Box, box: Box) {
      const animation = el.animate?.(
        [
          {
            transform: `translate(${was.x - box.x}px, ${was.y - box.y}px)`,
            width: `${was.width}px`,
            height: `${was.height}px`,
          },
          { transform: "none", width: `${box.width}px`, height: `${box.height}px` },
        ],
        { duration: 480, easing: "cubic-bezier(.16, 1, .3, 1)" },
      );
      if (animation) running.current.set(el, { animation, target: box });
    }
  }, [container, from, data, originY, scope]);
}
