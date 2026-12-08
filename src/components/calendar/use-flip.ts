"use client";

import { type RefObject, useLayoutEffect, useRef } from "react";

export interface FlipFrom {
  key: string;
  rect: DOMRect;
}

interface Box {
  x: number;
  y: number;
  height: number;
}

const MIN_MOVE = 1;

/**
 * After each commit, blocks (`[data-flip-key]`) whose place in `container` changed slide from the old
 * place to the new one. `from` is where the dropped block was drawn (the ghost); it applies once.
 * No animation on first sight of a key, under reduced motion, or for keys that appear twice.
 */
export function useFlip(container: RefObject<HTMLElement | null>, from?: FlipFrom | null): void {
  const previous = useRef(new Map<string, Box>());
  const usedFrom = useRef<FlipFrom | null>(null);
  const running = useRef(new WeakMap<Element, Animation>());

  useLayoutEffect(() => {
    const root = container.current;
    if (!root) return;
    const origin = root.getBoundingClientRect();
    const relative = (r: DOMRect): Box => ({
      x: r.left - origin.left,
      y: r.top - origin.top,
      height: r.height,
    });
    const els = [...root.querySelectorAll<HTMLElement>("[data-flip-key]")];
    const seen = new Map<string, number>();
    els.forEach((el) => seen.set(el.dataset.flipKey!, (seen.get(el.dataset.flipKey!) ?? 0) + 1));
    const fresh = from && from !== usedFrom.current ? from : null;
    usedFrom.current = from ?? usedFrom.current;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

    const next = new Map<string, Box>();
    for (const el of els) {
      const key = el.dataset.flipKey!;
      if (seen.get(key) !== 1) continue; // shortcut: an overnight block's two segments aren't animated
      const old = previous.current.get(key);
      // Mid-slide, the rect includes the transform: keep the box it is heading to.
      if (running.current.get(el)?.playState === "running" && old) {
        next.set(key, old);
        continue;
      }
      const box = relative(el.getBoundingClientRect());
      next.set(key, box);
      const was = fresh?.key === key ? relative(fresh.rect) : old;
      if (!was || reduced) continue;
      const dx = was.x - box.x;
      const dy = was.y - box.y;
      if (
        Math.abs(dx) < MIN_MOVE &&
        Math.abs(dy) < MIN_MOVE &&
        Math.abs(was.height - box.height) < MIN_MOVE
      )
        continue;
      const animation = el.animate?.(
        [
          { transform: `translate(${dx}px, ${dy}px)`, height: `${was.height}px` },
          { transform: "none", height: `${box.height}px` },
        ],
        { duration: 480, easing: "cubic-bezier(.16, 1, .3, 1)" },
      );
      if (animation) running.current.set(el, animation);
    }
    previous.current = next;
  });
}
