"use client";

import { createContext, createElement, useContext, useEffect, useState } from "react";

/** The instant the server rendered with, so the first browser render matches it (no hydration mismatch). */
const RenderedAt = createContext<number | null>(null);

export function NowProvider({ now, children }: { now: number; children: React.ReactNode }) {
  return createElement(RenderedAt.Provider, { value: now }, children);
}

/**
 * The current time in epoch ms, refreshed every minute. The now line, the Now strip and leave notes read it.
 * It starts at the server's render time, then moves to the browser's clock right after hydration.
 */
export function useNow(): number {
  const renderedAt = useContext(RenderedAt);
  const [now, setNow] = useState(() => renderedAt ?? Date.now());
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const id = setInterval(tick, 60_000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, []);
  return now;
}
