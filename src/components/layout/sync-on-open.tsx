"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { syncIfStaleAction } from "@/app/(app)/sync-action";

/** After first paint, syncs stale connections once and refreshes the page if anything changed. */
export function SyncOnOpen() {
  const router = useRouter();
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    // Failures are ignored here: they are stored on the connection and shown in Settings.
    syncIfStaleAction().then(
      ({ changed }) => {
        if (changed) router.refresh();
      },
      () => {},
    );
  }, [router]);
  return null;
}
