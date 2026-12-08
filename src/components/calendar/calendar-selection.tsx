"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { CalendarItem } from "@/modules/events/domain";

interface Selection {
  selected: CalendarItem | null;
  select: (item: CalendarItem, from: HTMLElement) => void;
  clear: () => void;
}

const SelectionContext = createContext<Selection | null>(null);

/**
 * Which block's panel is open. Escape closes it; focus goes back to the block that opened it.
 */
export function CalendarSelection({ children }: { children: React.ReactNode }) {
  const [selected, setSelected] = useState<CalendarItem | null>(null);
  const opener = useRef<HTMLElement | null>(null);

  const select = useCallback((item: CalendarItem, from: HTMLElement) => {
    opener.current = from;
    setSelected(item);
  }, []);
  const clear = useCallback(() => {
    setSelected(null);
    opener.current?.focus();
  }, []);

  useEffect(() => {
    if (!selected) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") clear();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [selected, clear]);

  return (
    <SelectionContext.Provider value={{ selected, select, clear }}>
      {children}
    </SelectionContext.Provider>
  );
}

export function useSelection(): Selection {
  const selection = useContext(SelectionContext);
  if (!selection) throw new Error("useSelection needs a CalendarSelection above it");
  return selection;
}
