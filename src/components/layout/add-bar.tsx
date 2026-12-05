"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";

const PLACEHOLDER = 'Add something, like "gym sunday 10am 1h", or ask Orbit';

/** Prototype bottom bar. Stage 1 only shows a notice on submit; Stage 4 replaces it. */
export function AddBar() {
  const input = useRef<HTMLInputElement>(null);
  const [notice, setNotice] = useState("");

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

  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => setNotice(""), 4000);
    return () => clearTimeout(id);
  }, [notice]);

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    setNotice("Adding arrives with tasks.");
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
      <p
        role="status"
        className={
          notice
            ? "fixed bottom-[92px] left-1/2 z-20 -translate-x-1/2 rounded-md bg-foreground px-3.5 py-2 text-sm text-primary-foreground"
            : "sr-only"
        }
      >
        {notice}
      </p>
    </div>
  );
}
