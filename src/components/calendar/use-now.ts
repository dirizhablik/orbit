"use client";

import { useEffect, useState } from "react";

/** The current time in epoch ms, refreshed every minute. Only the now line and Now strip read it. */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);
  return now;
}
