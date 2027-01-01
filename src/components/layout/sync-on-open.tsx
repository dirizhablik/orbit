"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { syncIfStaleAction } from "@/app/(app)/sync-action";
import { useCalendarChanged } from "@/components/editor/editor-provider";

/**
 * After first paint, syncs stale connections once and refreshes the page if anything changed. Only
 * the sync's changes freeze a live Ask answer: an area guess moves nothing it was checked against.
 */
export function SyncOnOpen() {
  const router = useRouter();
  const calendarChanged = useCalendarChanged();
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    // Failures are ignored here: they are stored on the connection and shown in Settings.
    syncIfStaleAction().then(
      ({ changed, guessed }) => {
        if (changed) calendarChanged(); // a live Ask answer was checked against the old calendar
        if (changed || guessed) router.refresh();
      },
      () => {},
    );
  }, [router, calendarChanged]);
  return null;
}
