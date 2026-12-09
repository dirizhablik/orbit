"use client";

import { useEffect, useRef, type FormEvent } from "react";
import type { TimeFormat } from "@/components/calendar/format";
import { useEditor } from "@/components/editor/editor-provider";
import type { LifeArea } from "@/modules/life-areas/domain";
import type { TimeZoneId } from "@/modules/shared/domain";

const PLACEHOLDER = 'Add something, like "gym sunday 10am 1h", or ask Orbit';

/**
 * Prototype bottom bar. Enter adds the text as a task to the Inbox. The layout passes the
 * profile's zone, areas and time format on every page: the bar never uses the browser's zone.
 * shortcut: the props are unused until the preview strip reads the text (Task 5).
 */
export function AddBar(_props: {
  zone: TimeZoneId;
  areas: readonly LifeArea[];
  timeFormat: TimeFormat;
}) {
  const input = useRef<HTMLInputElement>(null);
  const { taskOp } = useEditor();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing =
        t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t?.isContentEditable;
      if (e.key === "/" && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        input.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const text = input.current?.value.trim();
    if (!input.current || !text) return;
    taskOp("addTask", { text }, null, ({ title }) => `Added to Inbox: ${title}`);
    input.current.value = "";
  }

  return (
    <div className="px-7 pt-3.5 pb-5 max-[760px]:fixed max-[760px]:inset-x-0 max-[760px]:bottom-[62px] max-[760px]:z-[9] max-[760px]:bg-background max-[760px]:px-3 max-[760px]:py-2">
      <form
        onSubmit={onSubmit}
        className="flex items-center gap-2 rounded-[10px] border bg-card py-1.5 pr-1.5 pl-3.5 focus-within:ring-2 focus-within:ring-ring"
      >
        <input
          ref={input}
          aria-label="Add something or ask Orbit"
          placeholder={PLACEHOLDER}
          className="min-w-0 flex-1 bg-transparent py-1.5 outline-none placeholder:text-faint"
        />
        <kbd className="rounded border px-1.5 py-[3px] text-xs leading-none font-medium text-muted-foreground max-[760px]:hidden">
          /
        </kbd>
        <button
          type="submit"
          className="rounded-md bg-primary px-3.5 py-[7px] text-sm font-medium text-primary-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        >
          Add
        </button>
      </form>
    </div>
  );
}
