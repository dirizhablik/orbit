"use client";

import { useEffect, useEffectEvent } from "react";

export type ToastState =
  | { kind: "failed" }
  | { kind: "undoFailed" }
  | { kind: "done" | "notice"; id: number; text: string }
  | null;

const HIDE_AFTER_MS = 6000;
const button = "font-semibold underline underline-offset-3";

/**
 * One toast at a time, bottom centre (above the Add bar on phones). A success hides after 6 s;
 * a failure stays until Retry (a failed Undo has none) or Dismiss. The live region is always mounted so it is announced.
 */
export function Toast({
  toast,
  onUndo,
  onHide,
  onRetry,
  onDismiss,
}: {
  toast: ToastState;
  onUndo: () => void;
  onHide: () => void;
  onRetry: () => void;
  onDismiss: () => void;
}) {
  const doneId = toast && "id" in toast ? toast.id : null;
  const hide = useEffectEvent(onHide);
  useEffect(() => {
    if (doneId === null) return;
    const timer = setTimeout(() => hide(), HIDE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [doneId]);

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex justify-center px-4 max-[760px]:bottom-[132px]"
    >
      {toast && (
        <div className="pointer-events-auto flex items-center gap-3.5 rounded-md bg-foreground px-3.5 py-2 text-sm text-background shadow-lg">
          {toast.kind === "failed" ? (
            <>
              <span>Couldn&apos;t save</span>
              <button type="button" className={button} onClick={onRetry}>
                Retry
              </button>
              <button type="button" className={button} onClick={onDismiss}>
                Dismiss
              </button>
            </>
          ) : toast.kind === "undoFailed" ? (
            <>
              <span>Couldn&apos;t undo</span>
              <button type="button" className={button} onClick={onDismiss}>
                Dismiss
              </button>
            </>
          ) : toast.kind === "notice" ? (
            <span>{toast.text}</span>
          ) : (
            <>
              <span>{toast.text}</span>
              <button type="button" className={button} onClick={onUndo}>
                Undo
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
