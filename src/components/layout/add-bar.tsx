"use client";

import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { useAsk } from "@/components/ask/ask-sheet";
import type { TimeFormat } from "@/components/calendar/format";
import { useEditor, type AddProposal } from "@/components/editor/editor-provider";
import { whenText } from "@/components/tasks/format";
import { minuteOfDay } from "@/modules/events/domain";
import type { LifeArea } from "@/modules/life-areas/domain";
import { canonicalInstant, type TimeZoneId } from "@/modules/shared/domain";
import type { AddPlan } from "@/modules/tasks/application/add-from-bar";
import { isQuestion, readAddText } from "@/modules/tasks/domain";
import { AddPreview } from "./add-preview";

const PLACEHOLDER = 'Add something, like "gym sunday 10am 1h", or ask Orbit';
/** How long typing must pause before the server places the draft. */
const PLACE_AFTER_MS = 250;

/**
 * The bottom bar. It reads the text as you type (chips at once), asks the server where a draft
 * with a day would go, and Enter puts it there. The layout passes the profile's zone, areas and
 * time format on every page: the bar never uses the browser's zone.
 */
export function AddBar({
  zone,
  areas,
  timeFormat,
}: {
  zone: TimeZoneId;
  areas: readonly LifeArea[];
  timeFormat: TimeFormat;
}) {
  const input = useRef<HTMLInputElement>(null);
  const stripId = useId();
  const { taskOp, propose, previewAdd } = useEditor();
  const ask = useAsk();
  // `now` is when the text was typed: the reader's clock, read in the handler, not while rendering.
  const [typed, setTyped] = useState({ value: "", now: 0 });
  const [open, setOpen] = useState(false);
  /** The latest placement answer, with the text it was asked for. */
  const [answer, setAnswer] = useState<{ text: string; plan: AddPlan } | null>(null);

  const text = typed.value.trim();
  const now = canonicalInstant(typed.now);
  const draft = useMemo(
    () => (text.length < 2 ? null : readAddText(text, { now, zone, areas })),
    [text, now, zone, areas],
  );
  // Only the answer for the text as it is now: an older one could put the add somewhere else.
  const plan = answer?.text === text ? answer.plan : null;
  const shown = open ? draft : null;

  useEffect(() => {
    if (!draft || draft.day === null || draft.question) return;
    let latest = true;
    const timer = setTimeout(() => {
      previewAdd(draft).then(
        (result) => latest && result.ok && setAnswer({ text, plan: result }),
        () => {}, // no placement shown; Enter has the server plan again
      );
    }, PLACE_AFTER_MS);
    return () => {
      latest = false;
      clearTimeout(timer);
    };
  }, [draft, text, previewAdd]);

  const proposal = useMemo<AddProposal | null>(
    () =>
      shown?.day && plan?.kind === "slot"
        ? {
            date: shown.day,
            start: minuteOfDay(plan.start, shown.day, zone),
            end: minuteOfDay(plan.end, shown.day, zone),
            title: shown.title,
            lifeAreaId: shown.lifeAreaId,
            overlaps: plan.overlaps.length > 0,
            movedFrom: null,
          }
        : null,
    [shown, plan, zone],
  );
  useEffect(() => propose(proposal), [proposal, propose]);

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
    if (!text) return;
    setOpen(false);
    setTyped({ value: "", now: 0 });
    if (isQuestion(text)) return ask.open(text);
    // The preview's slot, only when it answered this exact text; otherwise the server plans again.
    const start = plan?.kind === "slot" ? plan.start : undefined;
    taskOp("addFromBar", start ? { text, start } : { text }, null, (saved) =>
      saved.start
        ? `Scheduled: ${saved.title}, ${whenText(saved.start, canonicalInstant(Date.now()), zone, timeFormat)}`
        : `Added to Inbox: ${saved.title}`,
    );
    setAnswer(null); // the slot is taken now: the same text typed again must be placed again
  }

  return (
    <div className="relative px-7 pt-3.5 pb-5 max-[760px]:fixed max-[760px]:inset-x-0 max-[760px]:bottom-[62px] max-[760px]:z-[9] max-[760px]:bg-background max-[760px]:px-3 max-[760px]:py-2">
      <div
        id={stripId}
        aria-live="polite"
        className="absolute inset-x-7 bottom-[calc(100%-6px)] z-[5] flex flex-wrap items-center gap-1.5 rounded-[10px] border bg-card px-2.5 py-2 text-[13px] shadow-[0_8px_24px_rgba(26,29,36,.08)] empty:hidden max-[760px]:inset-x-3"
      >
        {shown && (
          <AddPreview
            draft={shown}
            plan={plan}
            now={now}
            zone={zone}
            areas={areas}
            timeFormat={timeFormat}
          />
        )}
      </div>
      <form
        onSubmit={onSubmit}
        className="flex items-center gap-2 rounded-[10px] border bg-card py-1.5 pr-1.5 pl-3.5 focus-within:ring-2 focus-within:ring-ring"
      >
        <input
          ref={input}
          value={typed.value}
          onChange={(e) => {
            setTyped({ value: e.target.value, now: Date.now() });
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
          aria-label="Add something or ask Orbit"
          aria-describedby={stripId}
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
