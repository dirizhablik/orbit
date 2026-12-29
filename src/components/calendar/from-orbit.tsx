"use client";

import { useId, useMemo, useState } from "react";
import type { dismissNoticeAction, logSuggestionAction } from "@/app/(app)/notice-action";
import { useEditor } from "@/components/editor/editor-provider";
import type { answerRoutineSuggestionAction } from "@/app/(app)/settings/routine-action";
import type { Basic, BasicsContext, RoutineSuggestion } from "@/modules/basics/domain";
import type { CalendarItem } from "@/modules/events/domain";
import type { LifeArea } from "@/modules/life-areas/domain";
import { noticesFor, type Notice } from "@/modules/notices/domain";
import { canonicalInstant, type LocalDate, type TimeZoneId } from "@/modules/shared/domain";
import { dropText } from "./drag-copy";
import { formatClock, type TimeFormat } from "./format";
import { useNow } from "./use-now";

export interface NoticeActions {
  dismiss: typeof dismissNoticeAction;
  log: typeof logSuggestionAction;
  answerRoutine: typeof answerRoutineSuggestionAction;
}

const SNACK_MS = 15 * 60_000;
const pagerButton =
  "inline-grid h-6 min-w-6 place-items-center rounded-md border bg-card px-1.5 text-[13px] text-foreground hover:bg-muted";

/**
 * "From Orbit": the rules' notices for the shown day, from the live day and basics, one at a time
 * with a pager. A fix is one tap with the editor's Undo; "Not now" and "Got it" hide it for the day.
 */
export function FromOrbit({
  date,
  zone,
  timeFormat,
  items,
  basics,
  ahead = [],
  context,
  areas,
  dismissed,
  routineSuggestions = [],
  actions,
}: {
  date: LocalDate;
  zone: TimeZoneId;
  timeFormat: TimeFormat;
  /** The day's timed items as drawn, pending saves included. */
  items: readonly CalendarItem[];
  basics: readonly Basic[];
  /** The next two days' basics (their nights, for the sleep notices). */
  ahead?: readonly Basic[];
  context: BasicsContext;
  areas: readonly LifeArea[];
  /** Dismissed on the server for `date`. */
  dismissed: readonly string[];
  routineSuggestions?: readonly RoutineSuggestion[];
  actions: NoticeActions;
}) {
  const editor = useEditor();
  const nowMs = useNow();
  const headingId = useId();
  // Hidden at once on a tap, before (or without) the server knowing.
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const all = useMemo(
    () =>
      noticesFor({
        date,
        zone,
        now: canonicalInstant(nowMs),
        items,
        basics,
        ahead,
        routine: context.routine,
        places: context.places,
        areas,
        dismissed,
        routineSuggestions,
        clock: (at) => formatClock(at, zone, timeFormat),
      }),
    [
      date,
      zone,
      nowMs,
      items,
      basics,
      ahead,
      context,
      areas,
      dismissed,
      routineSuggestions,
      timeFormat,
    ],
  );
  const notices = all.filter((n) => !hidden.has(n.id));
  // Back to the first notice whenever the set changes.
  const ids = notices.map((n) => n.id).join(" ");
  const [page, setPage] = useState({ ids, index: 0 });
  const index = page.ids === ids ? page.index : 0;
  const notice = notices[index];
  if (!notice) return null;

  const hide = (id: string, on: boolean) =>
    setHidden((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  // Never blocks a fix or a dismissal: a failure is logged on the server, by code only.
  const log = (n: Notice, outcome: "accepted" | "dismissed") => {
    const fix = n.fix?.action;
    if (!fix || fix.kind === "routine") return; // the routine answer logs itself
    const at = fix.kind === "end_event" ? fix.end : fix.start;
    void actions.log({ kind: fix.logKind, areaId: n.areaId, at, outcome }).catch(() => {});
  };

  function runFix(n: Notice) {
    const fix = n.fix?.action;
    if (!fix) return;
    if (fix.kind === "routine") {
      // Hidden at once; it stays hidden for good, whether or not the save works.
      hide(n.id, true);
      void actions
        .answerRoutine({ meal: fix.meal, minute: fix.minute, accept: true })
        .catch(() => {});
      return;
    }
    if (fix.kind === "end_event") {
      const item = items.find((i) => i.key === fix.itemKey);
      if (!item || item.timing.kind !== "timed") return;
      const timing = { kind: "timed" as const, start: item.timing.start, end: fix.end };
      // One occurrence only, never the series; the live day then clears the notice.
      const started = editor.reschedule(
        item,
        timing,
        (scope) =>
          dropText(
            { kind: "resize", title: item.title, timing, newDay: null, overlap: null },
            zone,
            timeFormat,
            scope,
          ),
        "this",
      );
      if (!started) return;
    } else {
      const end = canonicalInstant(Date.parse(fix.start) + SNACK_MS);
      editor.addEvent(
        {
          title: "Snack",
          timing: { kind: "timed", start: fix.start, end },
          lifeAreaId: null,
          location: null,
          meetingLink: null,
          notes: null,
          busy: true,
        },
        `Snack added at ${formatClock(fix.start, zone, timeFormat)}`,
      );
      // A 15-minute snack doesn't change what the rule sees: without this the notice would offer
      // another snack after a reload. Stored like "Not now", but logged only as accepted.
      void actions.dismiss({ id: n.id, date }).catch(() => {});
    }
    hide(n.id, true);
    log(n, "accepted");
  }

  function dismiss(n: Notice) {
    hide(n.id, true);
    const fix = n.fix?.action;
    if (fix?.kind === "routine") {
      void actions
        .answerRoutine({ meal: fix.meal, minute: fix.minute, accept: false })
        .then((result) => result.ok)
        .catch(() => false)
        .then((ok) => {
          if (!ok) hide(n.id, false);
        });
      return;
    }
    log(n, "dismissed");
    void actions
      .dismiss({ id: n.id, date })
      .then((result) => result.ok)
      .catch(() => false)
      .then((ok) => {
        if (!ok) hide(n.id, false);
      });
  }

  const turn = (step: number) =>
    setPage({ ids, index: (index + step + notices.length) % notices.length });

  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} className="mb-1.5 text-[13px] font-semibold text-muted-foreground">
        From Orbit
      </h2>
      <div className="rounded-[10px] border bg-card px-3.5 py-3">
        <div className="flex items-start justify-between gap-2">
          <b className="block font-semibold">{notice.title}</b>
          {notices.length > 1 && (
            <span className="flex items-center gap-1 text-[12.5px] whitespace-nowrap text-muted-foreground tabular-nums">
              {index + 1} of {notices.length}
              <button
                type="button"
                className={pagerButton}
                aria-label="Previous message"
                onClick={() => turn(-1)}
              >
                ‹
              </button>
              <button
                type="button"
                className={pagerButton}
                aria-label="Next message"
                onClick={() => turn(1)}
              >
                ›
              </button>
            </span>
          )}
        </div>
        {notice.body && <p className="mt-0.5 text-sm text-muted-foreground">{notice.body}</p>}
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          {notice.fix && (
            <button
              type="button"
              className="rounded-md border border-foreground bg-foreground px-2.5 py-1 text-[13px] font-medium text-background active:scale-[.97]"
              onClick={() => runFix(notice)}
            >
              {notice.fix.label}
            </button>
          )}
          <button
            type="button"
            className="text-sm font-medium underline underline-offset-3"
            onClick={() => dismiss(notice)}
          >
            {notice.fix ? "Not now" : "Got it"}
          </button>
        </div>
      </div>
    </section>
  );
}
