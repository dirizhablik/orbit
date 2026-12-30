"use client";

import { useEffect, useId, useMemo } from "react";
import { useRouter } from "next/navigation";
import type { BatchStep } from "@/app/(app)/ask-action";
import { formatClock, formatDuration, type TimeFormat } from "@/components/calendar/format";
import { useEditor, type AddProposal } from "@/components/editor/editor-provider";
import { itemQueueKey } from "@/components/editor/pending";
import { whenText } from "@/components/tasks/format";
import type { AskAnswer } from "@/modules/assistant/application";
import type { AssistantAction, Mood, TaskBooking } from "@/modules/assistant/domain";
import { minuteOfDay } from "@/modules/events/domain";
import {
  localDateAt,
  type Instant,
  type LocalDate,
  type TimeZoneId,
} from "@/modules/shared/domain";
import { FreeTimePicker } from "./free-time-picker";

const BUTTON =
  "rounded-md px-2.5 py-1 text-[13px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring";
const PRIMARY = `${BUTTON} bg-primary text-primary-foreground hover:bg-primary/85`;
const QUIET = `${BUTTON} border bg-card hover:bg-muted`;
const MISFITS: Partial<Record<NonNullable<AskAnswer["intent"]>, string>> = {
  free_time: "Doesn't fit",
  plan_day: "Doesn't fit today",
};

/** The suggestion chips: each asks its question. */
export function Chips({ chips, onAsk }: { chips: readonly string[]; onAsk(q: string): void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {chips.map((chip) => (
        <button
          key={chip}
          type="button"
          onClick={() => onAsk(chip)}
          className="rounded-full border bg-card px-3 py-1.5 text-[13px] outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
        >
          {chip}
        </button>
      ))}
    </div>
  );
}

type Tap = Exclude<AssistantAction, { kind: "open" }>;

const PARTIAL = "Couldn't save all of it. Check your calendar.";

/** The writes a tap makes, as the existing editor, task and habit actions take them. */
function stepsOf(action: Tap): BatchStep[] {
  const create = (e: { title: string; start: Instant; end: Instant; lifeAreaId: unknown }) => ({
    op: "create" as const,
    input: {
      title: e.title,
      timing: { kind: "timed", start: e.start, end: e.end },
      lifeAreaId: e.lifeAreaId,
      location: null,
      meetingLink: null,
      notes: null,
      busy: true,
    },
  });
  // One occurrence of a series is changed or cancelled alone.
  const scope = (t: { kind: string }) => (t.kind === "occurrence" ? { scope: "this" } : {});
  switch (action.kind) {
    case "add_event":
      return [create(action.event)];
    case "add_events":
      return action.events.map(create);
    case "edit_event":
      return [
        {
          op: "update",
          input: {
            target: action.target,
            patch: { timing: { kind: "timed", start: action.start, end: action.end } },
            ...scope(action.target),
          },
        },
      ];
    case "cancel_event":
      return [
        { op: "delete", input: { target: action.target, ...scope(action.target) } },
        ...(action.followUp
          ? [
              {
                op: "addTask" as const,
                input: { text: action.followUp.title, lifeAreaId: action.followUp.lifeAreaId },
              },
            ]
          : []),
      ];
    case "add_task":
      return [{ op: "addTask", input: { text: action.title, lifeAreaId: action.lifeAreaId } }];
    case "schedule_task":
      return [{ op: "schedule", input: { taskId: action.taskId, start: action.start } }];
    case "schedule_tasks":
      return action.tasks.map((t) => ({
        op: "schedule",
        input: { taskId: t.taskId, start: t.start },
      }));
    case "create_habit":
      return [
        {
          op: "createHabit",
          input: {
            lifeAreaId: action.lifeAreaId,
            title: action.title,
            cadence: { kind: "per_week", times: action.timesPerWeek },
            counting: "events",
            keyword: action.title,
          },
        },
      ];
  }
}

/**
 * The items a tap writes, as the editor queues them: a later save of one makes its Undo stale. An
 * event is named both ways, as `keyOf` names it with and without its series.
 */
function keysOf(action: Tap): string[] {
  switch (action.kind) {
    case "edit_event":
    case "cancel_event":
      return [...new Set([action.itemKey, itemQueueKey(action.itemKey)])];
    case "schedule_task":
    case "schedule_tasks":
      return bookingsOf(action).map((t) => `task:${t.taskId}`);
    default:
      return [];
  }
}

const bookingsOf = (action: AssistantAction): TaskBooking[] =>
  action.kind === "schedule_task" ? [action] : action.kind === "schedule_tasks" ? action.tasks : [];

/** What a tap did, as its result line and its toast. */
function resultOf(action: Tap, now: Instant, zone: TimeZoneId, timeFormat: TimeFormat): string {
  const when = (at: Instant) => whenText(at, now, zone, timeFormat);
  switch (action.kind) {
    case "add_event":
      return `Added ${action.event.title}, ${when(action.event.start)}`;
    case "add_events": {
      const [first, ...rest] = action.events;
      if (!first) return "Added";
      return `Added ${first.title}, ${when(first.start)}${rest.length ? ` and ${rest.length} more` : ""}`;
    }
    case "edit_event":
      return `Now from ${formatClock(action.start, zone, timeFormat)} to ${formatClock(action.end, zone, timeFormat)}`;
    case "cancel_event":
      return action.followUp
        ? `Skipped. Added "${action.followUp.title}" to your Inbox.`
        : "Skipped.";
    case "add_task":
      return `Added to Inbox: ${action.title}`;
    case "schedule_task":
      return `Scheduled: ${action.title}, ${when(action.start)}`;
    case "schedule_tasks":
      return `Scheduled ${action.tasks.length} ${action.tasks.length === 1 ? "task" : "tasks"}`;
    case "create_habit":
      return `New habit: ${action.title}`;
  }
}

/** An idea's or a task's own row: its title, and how long when it has a time. */
function rowOf(action: AssistantAction): { title: string; minutes: number | null } {
  const span = (r: { start: Instant; end: Instant }) =>
    (Date.parse(r.end) - Date.parse(r.start)) / 60_000;
  switch (action.kind) {
    case "add_event":
      return { title: action.event.title, minutes: span(action.event) };
    case "schedule_task":
      return { title: action.title, minutes: span(action) };
    case "add_task":
    case "create_habit":
      return { title: action.title, minutes: null };
    default:
      return { title: action.label, minutes: null };
  }
}

/**
 * One answer (prototype `.a`): its lines, the free-time picker, its taps and what doesn't fit.
 * A tap goes through the editor with one Undo, and its button gives way to its result line.
 * Taps with a "why" are rows (ideas, tasks); the others share one row, and taking one takes the row.
 */
export function AnswerView({
  answer,
  now,
  zone,
  timeFormat,
  chips,
  onAsk,
  onPick,
  onClose,
  applied,
  onApplied,
  preview = false,
}: {
  answer: AskAnswer;
  now: Instant;
  zone: TimeZoneId;
  timeFormat: TimeFormat;
  chips: readonly string[];
  onAsk(question: string): void;
  onPick(picker: { slotStart: Instant | null; mood: Mood }): void;
  onClose(): void;
  /** Result lines by action index; "" for a task row that "Add all" booked. */
  applied: Readonly<Record<number, string>>;
  onApplied(next: (prev: Readonly<Record<number, string>>) => Record<number, string>): void;
  /** The newest answer: a day plan's blocks not yet added show on the calendar while it's open. */
  preview?: boolean;
}) {
  const editor = useEditor();
  const { showPreviews } = editor;
  const router = useRouter();
  const id = useId();
  const { actions, lines, misfits, picker, intent } = answer;
  const indexes = actions.map((_, i) => i);
  const rows = indexes.filter((i) => actions[i]!.detail !== undefined);
  const taskRows = rows.filter((i) => actions[i]!.kind === "schedule_task");
  const shared = indexes.filter((i) => !rows.includes(i));
  const takenShared = shared.find((i) => applied[i] !== undefined);

  /** "Add all" books only the tasks not already added one by one. */
  const unbooked = (action: AssistantAction): AssistantAction =>
    action.kind === "schedule_tasks"
      ? {
          ...action,
          tasks: action.tasks.filter(
            (t) =>
              !taskRows.some((j) => {
                const row = actions[j]!;
                return (
                  applied[j] !== undefined &&
                  row.kind === "schedule_task" &&
                  row.taskId === t.taskId
                );
              }),
          ),
        }
      : action;

  function apply(i: number) {
    const action = unbooked(actions[i]!);
    if (action.kind === "open") {
      router.push(action.href);
      onClose();
      return;
    }
    const text = resultOf(action, now, zone, timeFormat);
    // Shown at once, like the editor's saves; "Add all" also takes the task rows not yet added.
    const taken = [
      i,
      ...(action.kind === "schedule_tasks" ? taskRows.filter((j) => applied[j] === undefined) : []),
    ];
    onApplied((prev) => ({
      ...prev,
      ...Object.fromEntries(taken.map((j) => [j, j === i ? text : ""])),
    }));
    void editor.batch(stepsOf(action), text, keysOf(action)).then((outcome) => {
      if (outcome === "saved") return;
      // Failed: the buttons come back. Partly saved: sending it again would repeat what stayed.
      onApplied((prev) => {
        const next = { ...prev };
        for (const j of taken) delete next[j];
        if (outcome === "partial") next[i] = PARTIAL;
        return next;
      });
    });
  }

  const previews = useMemo(() => {
    if (!preview || intent !== "plan_day") return [];
    const booked = new Set(
      actions
        .flatMap((a, i) => (applied[i] === undefined ? [] : bookingsOf(a)))
        .map((t) => t.taskId),
    );
    const shown = new Map<string, AddProposal>();
    for (const t of actions.flatMap(bookingsOf)) {
      if (booked.has(t.taskId) || shown.has(t.taskId)) continue;
      const date = localDateAt(Date.parse(t.start), zone) as LocalDate;
      shown.set(t.taskId, {
        date,
        start: minuteOfDay(t.start, date, zone),
        end: minuteOfDay(t.end, date, zone),
        title: t.title,
        lifeAreaId: t.lifeAreaId,
        overlaps: false,
      });
    }
    return [...shown.values()];
  }, [preview, intent, actions, applied, zone]);
  useEffect(() => {
    if (previews.length === 0) return;
    showPreviews(previews);
    return () => showPreviews([]);
  }, [previews, showPreviews]);

  const [lead, ...facts] = lines;
  const sharedShown = shared.filter((i) => {
    const action = unbooked(actions[i]!);
    return action.kind !== "schedule_tasks" || action.tasks.length > 0;
  });
  return (
    <div className="grid gap-3 leading-[1.55]">
      {lead && <p className="m-0">{lead}</p>}
      {facts.length > 0 && (
        <ul className="m-0 grid gap-1 pl-[18px] text-sm text-muted-foreground">
          {facts.map((fact, n) => (
            <li key={n}>{fact}</li>
          ))}
        </ul>
      )}
      {intent === null && <Chips chips={chips} onAsk={onAsk} />}
      {intent === "free_time" && picker && (
        <FreeTimePicker
          picker={picker}
          now={now}
          zone={zone}
          timeFormat={timeFormat}
          onPick={onPick}
        />
      )}
      {takenShared !== undefined ? (
        <p className="m-0 text-sm text-muted-foreground">{applied[takenShared]}</p>
      ) : (
        sharedShown.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            {sharedShown.map((i, n) => (
              <button
                key={i}
                type="button"
                onClick={() => apply(i)}
                className={n === 0 ? PRIMARY : QUIET}
              >
                {actions[i]!.label}
              </button>
            ))}
          </div>
        )
      )}
      {rows.length > 0 && (
        <ul className="m-0 list-none p-0 text-sm">
          {rows.map((i) => {
            const action = actions[i]!;
            const { title, minutes } = rowOf(action);
            const titleId = `${id}-${i}`;
            return (
              <li
                key={i}
                aria-labelledby={titleId}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2.5 border-t py-2.5"
              >
                <span>
                  <b id={titleId} className="font-semibold">
                    {title}
                  </b>
                  {minutes !== null && (
                    <span className="ml-1.5 text-muted-foreground tabular-nums">
                      {formatDuration(minutes)}
                    </span>
                  )}
                  <small className="mt-0.5 block text-[13px] leading-[1.45] text-muted-foreground">
                    {action.detail}
                  </small>
                </span>
                {applied[i] === undefined ? (
                  <button type="button" onClick={() => apply(i)} className={QUIET}>
                    {action.label}
                  </button>
                ) : (
                  applied[i] && (
                    <span className="max-w-[12rem] text-right text-[13px] text-muted-foreground">
                      {applied[i]}
                    </span>
                  )
                )}
              </li>
            );
          })}
        </ul>
      )}
      {misfits.length > 0 && (
        <div className="grid gap-1">
          {intent && MISFITS[intent] && (
            <h3 className="m-0 text-[13px] font-semibold text-muted-foreground">
              {MISFITS[intent]}
            </h3>
          )}
          <ul className="m-0 grid list-none gap-1 p-0 text-[13px] text-muted-foreground">
            {misfits.map((m, n) => (
              <li key={n}>
                <b className="font-semibold text-foreground">{m.title}</b>
                {": "}
                {m.why}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
