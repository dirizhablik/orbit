"use client";

import { useEffect, useId, useMemo, type RefObject } from "react";
import { useRouter } from "next/navigation";
import type { BatchStep } from "@/app/(app)/ask-action";
import { formatClock, formatDuration, type TimeFormat } from "@/components/calendar/format";
import {
  NO_PREVIEWS,
  useEditor,
  type AddProposal,
  type Previews,
} from "@/components/editor/editor-provider";
import { itemQueueKey } from "@/components/editor/pending";
import { whenText } from "@/components/tasks/format";
import type { AskAnswer } from "@/modules/assistant/application";
import type { AssistantAction, Mood, NewEvent, TaskBooking } from "@/modules/assistant/domain";
import { planAt } from "@/modules/assistant/domain/answer";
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
  ai: "Doesn't fit",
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
const weekdayShort = (date: LocalDate) =>
  new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short" }).format(Date.parse(date));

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

/** Cards of plan `plan` not yet applied. */
export function changesLeft(
  answer: AskAnswer,
  plan: number,
  applied: Record<number, string>,
): number {
  return planAt(answer, plan).actions.filter((_, i) => applied[i] === undefined).length;
}

/**
 * One answer (prototype `.a`): its lines, the free-time picker, its taps and what doesn't fit.
 * A tap goes through the editor with one Undo, and its button gives way to its result line.
 * Taps with a "why" are rows (ideas, tasks); the others share one row, and taking one takes the row.
 * An AI answer's taps are all rows (cards): a card applies what it needs with it, and "Apply all"
 * applies every card left.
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
  plan,
  onPlan,
  newest = false,
  frozen = null,
  controls: controlsRef,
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
  /** The selected plan of an answer with versions, and how the tabs pick another. */
  plan: number;
  onPlan(n: number): void;
  /**
   * The newest answer: its blocks not yet added show on the calendar while it's open, and only here
   * can an AI answer's cards apply (an older one was checked against a calendar since changed).
   */
  newest?: boolean;
  /**
   * Why a live answer stopped being live: the calendar changed since it was checked, or the sheet
   * closed. A frozen answer offers no taps that write (its links stay) and shows no ghosts.
   */
  frozen?: null | "changed" | "closed";
  /** The live answer fills it, so the phone bar's "Apply all" runs this answer's own batch. */
  controls?: RefObject<{ applyAll(): void } | null>;
}) {
  const editor = useEditor();
  const { showPreviews } = editor;
  const router = useRouter();
  const id = useId();
  const { lines, picker, intent, plans } = answer;
  const { actions, misfits } = planAt(answer, plan);
  // Once any card of the plan is applied, the other plans are set aside until Undo.
  const picked = Object.keys(applied).length > 0;
  const ai = intent === "ai";
  // Any answer stops once frozen; only the newest AI answer's cards apply (older ones were checked
  // against another calendar).
  const live = frozen === null && (!ai || newest);
  const indexes = actions.map((_, i) => i);
  const rows = indexes.filter((i) => ai || actions[i]!.detail !== undefined);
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

  // What a card needs and the cards themselves are never "open" (check-proposals.ts).
  const tapAt = (j: number) => actions[j] as Tap;
  const unapplied = (j: number) => applied[j] === undefined;
  const needsOf = (j: number) => (actions[j]!.needs ?? []).filter(unapplied);

  function apply(i: number) {
    const action = unbooked(actions[i]!);
    if (action.kind === "open") {
      router.push(action.href);
      onClose();
      return;
    }
    const text = resultOf(action, now, zone, timeFormat);
    // What it needs and isn't applied yet goes first, in the listed order, in the same batch.
    const needed = needsOf(i);
    const taps = [...needed.map(tapAt), action];
    const taken = [
      ...needed.map((j) => [j, resultOf(tapAt(j), now, zone, timeFormat)] as const),
      [i, text] as const,
      // "Add all" also takes the task rows not yet added.
      ...(action.kind === "schedule_tasks" ? taskRows.filter(unapplied) : []).map(
        (j) => [j, ""] as const,
      ),
    ];
    write(taps, taken, text, i);
  }

  /** "Apply all": every card left, each after what it needs, as one batch. */
  function applyAll(cards: number[]) {
    const order: number[] = [];
    for (const i of cards) {
      for (const j of [...needsOf(i), i]) if (!order.includes(j)) order.push(j);
    }
    const taken = order.map((j) => [j, resultOf(tapAt(j), now, zone, timeFormat)] as const);
    const text = `Applied ${order.length} ${order.length === 1 ? "change" : "changes"}`;
    write(order.map(tapAt), taken, text, order.at(-1)!);
  }

  /** One batch with one Undo; `taken` are the result lines by index, shown at once. */
  function write(taps: Tap[], taken: (readonly [number, string])[], text: string, last: number) {
    // Shown at once, like the editor's saves.
    onApplied((prev) => ({ ...prev, ...Object.fromEntries(taken) }));
    const steps = taps.flatMap(stepsOf);
    const keys = [...new Set(taps.flatMap(keysOf))];
    // Undone from the toast: the taps come back, and what needs them takes them along again.
    const undone = () =>
      onApplied((prev) => {
        const next = { ...prev };
        for (const [j] of taken) delete next[j];
        return next;
      });
    void editor.batch(steps, text, keys, undone).then((outcome) => {
      if (outcome === "saved") return;
      // Failed: the buttons come back. Partly saved: sending any of it again would repeat what
      // stayed, so they stay taken and one says so.
      onApplied((prev) => {
        const next = { ...prev };
        for (const [j] of taken) {
          if (outcome === "partial") next[j] = j === last ? PARTIAL : "";
          else delete next[j];
        }
        return next;
      });
    });
  }

  const previews = useMemo(() => {
    // Free-time ideas are alternatives in one slot, not a plan: stacked ghosts would be noise.
    if (!newest || frozen !== null || intent === "free_time") return NO_PREVIEWS;
    const { actions } = planAt(answer, plan);
    const booked = new Set(
      actions
        .flatMap((a, i) => (applied[i] === undefined ? [] : bookingsOf(a)))
        .map((t) => t.taskId),
    );
    // Taking one choice of the shared row takes the others (a skip leaves no event to move).
    const inShared = (j: number) => intent !== "ai" && actions[j]!.detail === undefined;
    const sharedTaken = actions.some((_, j) => inShared(j) && applied[j] !== undefined);
    // A task is booked by "Add all" and by its own row: one ghost, keyed by the task.
    const shown = new Map<string, AddProposal>();
    const leaving: Previews["leaving"][number][] = [];
    const dateOf = (at: string) => localDateAt(Date.parse(at), zone) as LocalDate;
    // "3pm" on the same day, else "Fri 3pm": where a moved event is now.
    const movedFrom = (was: string, to: string) => {
      const day = dateOf(was);
      const clock = formatClock(was, zone, timeFormat);
      return day === dateOf(to) ? clock : `${weekdayShort(day)} ${clock}`;
    };
    actions.forEach((a, i) => {
      if (applied[i] !== undefined || (sharedTaken && inShared(i))) return;
      if (a.kind === "cancel_event" && a.was) {
        leaving.push({ key: a.itemKey, date: dateOf(a.was.start) });
        return;
      }
      if (a.kind === "edit_event") leaving.push({ key: a.itemKey, date: dateOf(a.was.start) });
      const blocks: (NewEvent & { key: string })[] =
        a.kind === "add_event"
          ? [{ ...a.event, key: `${i}` }]
          : a.kind === "add_events"
            ? a.events.map((e, n) => ({ ...e, key: `${i}:${n}` }))
            : a.kind === "edit_event"
              ? [
                  {
                    title: a.title,
                    start: a.start,
                    end: a.end,
                    lifeAreaId: a.lifeAreaId,
                    key: `${i}`,
                  },
                ]
              : bookingsOf(a)
                  .filter((t) => !booked.has(t.taskId))
                  .map((t) => ({ ...t, key: `task:${t.taskId}` }));
      for (const b of blocks) {
        if (shown.has(b.key)) continue;
        const date = localDateAt(Date.parse(b.start), zone) as LocalDate;
        shown.set(b.key, {
          date,
          start: minuteOfDay(b.start, date, zone),
          end: minuteOfDay(b.end, date, zone),
          title: b.title,
          lifeAreaId: b.lifeAreaId,
          overlaps: false,
          movedFrom: a.kind === "edit_event" ? movedFrom(a.was.start, a.start) : null,
        });
      }
    });
    return { adds: [...shown.values()], leaving };
  }, [newest, frozen, intent, answer, plan, applied, zone, timeFormat]);
  useEffect(() => {
    if (previews.adds.length === 0 && previews.leaving.length === 0) return;
    showPreviews(previews);
    return () => showPreviews(NO_PREVIEWS);
  }, [previews, showPreviews]);

  const [lead, ...facts] = lines;
  const cardsLeft = ai ? rows.filter(unapplied) : [];
  useEffect(() => {
    if (!controlsRef) return;
    const mine = { applyAll: () => applyAll(cardsLeft) };
    controlsRef.current = mine;
    return () => {
      if (controlsRef.current === mine) controlsRef.current = null;
    };
  });
  const sharedLeft = shared.filter((i) => {
    const action = unbooked(actions[i]!);
    return action.kind !== "schedule_tasks" || action.tasks.length > 0;
  });
  // A frozen answer keeps only its links ("Open Me"): they don't change the calendar.
  const sharedShown = sharedLeft.filter((i) => live || actions[i]!.kind === "open");
  // Taps a frozen answer no longer offers, so it says how to get them back.
  const tapsLeft = ai
    ? cardsLeft.length
    : rows.filter(unapplied).length +
      (takenShared === undefined
        ? sharedLeft.filter((i) => actions[i]!.kind !== "open").length
        : 0);
  return (
    <div className="grid gap-3 leading-[1.55]">
      {ai &&
        lines.map((line, n) => (
          <p key={n} className="m-0">
            {line}
          </p>
        ))}
      {plans.length >= 2 && (
        <div className="flex flex-wrap gap-2">
          {plans.map((p, n) => (
            <button
              key={n}
              type="button"
              aria-pressed={n === plan}
              disabled={picked && n !== plan}
              onClick={() => onPlan(n)}
              className={`${QUIET} disabled:opacity-50 aria-pressed:border-primary aria-pressed:bg-muted`}
            >
              {p.name}
            </button>
          ))}
        </div>
      )}
      {plans.length >= 2 && picked && (
        <p className="m-0 text-sm text-muted-foreground">You picked {plans[plan]!.name}</p>
      )}
      {!ai && lead && <p className="m-0">{lead}</p>}
      {!ai && facts.length > 0 && (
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
            const { title, minutes } = ai ? { title: action.label, minutes: null } : rowOf(action);
            const needed = needsOf(i);
            const sub = ai
              ? needed.length > 0 && `Also: ${needed.map((j) => actions[j]!.label).join(", ")}`
              : action.detail;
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
                  {sub && (
                    <small className="mt-0.5 block text-[13px] leading-[1.45] text-muted-foreground">
                      {sub}
                    </small>
                  )}
                </span>
                {applied[i] === undefined
                  ? live && (
                      <button
                        type="button"
                        onClick={() => apply(i)}
                        // Every card's button says "Apply": the name says which card.
                        aria-label={ai ? `Apply: ${action.label}` : undefined}
                        className={QUIET}
                      >
                        {ai ? "Apply" : action.label}
                      </button>
                    )
                  : applied[i] && (
                      <span className="max-w-[12rem] text-right text-[13px] text-muted-foreground">
                        {applied[i]}
                      </span>
                    )}
              </li>
            );
          })}
        </ul>
      )}
      {live && cardsLeft.length >= 2 && (
        <div>
          <button type="button" onClick={() => applyAll(cardsLeft)} className={PRIMARY}>
            Apply all
          </button>
        </div>
      )}
      {!live && tapsLeft > 0 && (
        <p className="m-0 text-sm text-muted-foreground">
          {frozen === "changed" && "Your calendar changed. "}Ask again to use this plan.
        </p>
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
