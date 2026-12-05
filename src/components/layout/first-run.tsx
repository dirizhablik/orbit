"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { runFirstRun } from "@/app/(app)/first-run-action";

/** One-time setup on first sign-in: adopts the browser time zone and seeds life areas. */
export function FirstRun({ status }: { status: string }) {
  const router = useRouter();
  const started = useRef(false);
  useEffect(() => {
    if (status !== "not_started" || started.current) return;
    started.current = true;
    // On failure, do nothing: the status stays not_started, so the next page load retries.
    runFirstRun(Intl.DateTimeFormat().resolvedOptions().timeZone).then(
      () => router.refresh(),
      () => {},
    );
  }, [status, router]);
  return null;
}
