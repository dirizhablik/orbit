"use client";

import {
  Suspense,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { usePathname, useSearchParams } from "next/navigation";
import type {
  ActionResult,
  answerAreaAction,
  createEventAction,
  deleteEventAction,
  undoEventAction,
  updateEventAction,
} from "@/app/(app)/event-action";
import type {
  addFromBarAction,
  addTaskAction,
  deleteTaskAction,
  previewAddAction,
  scheduleTaskAction,
  setTaskDoneAction,
  undoTaskAction,
  updateTaskAction,
} from "@/app/(app)/task-action";
import type {
  applyBatchAction,
  BatchStep,
  BatchUndo,
  undoBatchAction,
} from "@/app/(app)/ask-action";
import type {
  eatMealAction,
  moveMealAction,
  moveSleepAction,
  resetMealAction,
  resetSleepAction,
  skipMealAction,
  undoMealAction,
  undoSleepAction,
} from "@/app/(app)/basics-action";
import type { MealUndo, SleepUndo } from "@/modules/basics/application";
import type { MealChange } from "@/modules/basics/domain";
import {
  ruleWeekStart,
  type CalendarDay,
  type CalendarItem,
  type EventPatch,
  type Scope,
  type TimingInput,
  type Undo,
  type Weekday,
} from "@/modules/events/domain";
import type { LifeArea } from "@/modules/life-areas/domain";
import {
  canonicalInstant,
  type Instant,
  type LifeAreaId,
  type LocalDate,
  type TaskId,
  type TimeZoneId,
} from "@/modules/shared/domain";
import { readAddText, type TaskUndo } from "@/modules/tasks/domain";
import { answerNames, sortedText } from "./area-answer";
import {
  draftFrom,
  followStart,
  newDraft,
  rangeDraft,
  newEventOf,
  patchOf,
  timingOf,
  type Draft,
} from "./draft";
import {
  applyPending,
  batchKeys,
  hiddenTasksOf,
  keyOf,
  pendingOf,
  savesReducer,
  withPatch,
  type MealInput,
  type Pending,
  type Save,
  type TaskAction,
  type TaskInputs,
  type TaskText,
} from "./pending";
import { ScopeDialog, type ScopeAsk } from "./scope-dialog";
import { Toast } from "./toast";

export interface EditorActions {
  create: typeof createEventAction;
  update: typeof updateEventAction;
  delete: typeof deleteEventAction;
  undo: typeof undoEventAction;
  answerArea: typeof answerAreaAction;
  addTask: typeof addTaskAction;
  updateTask: typeof updateTaskAction;
  setTaskDone: typeof setTaskDoneAction;
  deleteTask: typeof deleteTaskAction;
  undoTask: typeof undoTaskAction;
  schedule: typeof scheduleTaskAction;
  addFromBar: typeof addFromBarAction;
  previewAdd: typeof previewAddAction;
  skipMeal: typeof skipMealAction;
  eatMeal: typeof eatMealAction;
  moveMeal: typeof moveMealAction;
  resetMeal: typeof resetMealAction;
  undoMeal: typeof undoMealAction;
  moveSleep: typeof moveSleepAction;
  resetSleep: typeof resetSleepAction;
  undoSleep: typeof undoSleepAction;
  batch: typeof applyBatchAction;
  undoBatch: typeof undoBatchAction;
}

/** Where the add bar's draft would go, drawn as a ghost: minutes of `date`, in the profile zone. */
export interface AddProposal {
  date: LocalDate;
  start: number;
  end: number;
  title: string;
  lifeAreaId: LifeAreaId | null;
  overlaps: boolean;
  /** The ghost of a moved event: where it is now ("3pm", "Fri 3pm"); null for an add. */
  movedFrom: string | null;
}

/** An open Ask answer's plan on the calendar: ghosts to draw, and items it moves or skips. */
export interface Previews {
  adds: readonly AddProposal[];
  /** Item keys (the action's `itemKey`) of events the plan moves or skips, and their day. */
  leaving: readonly { key: string; date: LocalDate }[];
}
export const NO_PREVIEWS: Previews = { adds: [], leaving: [] };

interface Open {
  item: CalendarItem;
  isNew: boolean;
  mode: "card" | "panel";
  /** What opened it: the card's anchor. */
  from: HTMLElement;
}

export interface Editor {
  open: Open | null;
  draft: Draft | null;
  select(item: CalendarItem, from: HTMLElement): void;
  /** A 1-hour event at the half hour under `minute`, or, given `endMinute`, that exact range. */
  createAt(date: LocalDate, minute: number, from: HTMLElement, endMinute?: number): void;
  change(next: Partial<Draft>): void;
  showDetails(): void;
  /** Saves and closes; given `which`, only if that is still the open one. */
  close(which?: Open): void;
  /**
   * Saves and closes without returning focus: focusing the opener could scroll under a drag.
   * False when a scope question is open (the card's change asks first): the drag mustn't start.
   */
  closeForDrag(): boolean;
  remove(): void;
  /**
   * Answers "Which area?" for the open event (its series, for an occurrence): shown at once,
   * saved as the user's areas, toasted.
   */
  answerArea(areas: {
    lifeAreaId: LifeAreaId | null;
    alsoLifeAreaIds: readonly LifeAreaId[];
  }): void;
  /**
   * Saves any open editor, then saves `timing` for `item` (asking the scope when it repeats, unless
   * `scope` is given); `text(scope)` is the success toast. True when a save started: false when
   * something blocked it, or while it waits for the scope answer.
   */
  reschedule(
    item: CalendarItem,
    timing: TimingInput,
    text: (scope: Scope) => string,
    scope?: Scope,
  ): boolean;
  /** Creates a one-off event without opening it: drawn at once, toasted with `text` and Undo. */
  addEvent(input: Required<Omit<EventPatch, "rule" | "alsoLifeAreaIds">>, text: string): void;
  /** `days` with pending saves over them; given `asOf`, not those the days already hold. */
  withPending(days: readonly CalendarDay[], asOf?: number): CalendarDay[];
  /** A view shows server days read at `asOf`; `usePendingDays` calls it. */
  refreshed(asOf: number): void;
  /**
   * Puts the task on the calendar at `start`, drawn at once; `text` is the success toast. Given
   * `replaces` (a missed task's block key), that block is hidden until the server moves it.
   */
  schedule(
    task: { id: TaskId; title: string; lifeAreaId: LifeAreaId | null; minutes: number },
    start: Instant,
    text: string,
    replaces?: string,
  ): void;
  /**
   * Saves a task change, queued per task (`taskId` null for an add); `text` is the success toast.
   * A bar add given a start is drawn there at once, like `schedule`.
   */
  taskOp<A extends TaskAction>(
    action: A,
    input: TaskInputs[A],
    taskId: TaskId | null,
    text: TaskText,
  ): void;
  /**
   * Saves a meal change (`minute` for a move), queued per date and meal: drawn at once, toasted
   * with `text` and Undo; a failure puts the meal back.
   */
  meal(action: MealChange["action"], input: MealInput, text: string): void;
  /** Unsaved meal changes, for `withMealSaves`. */
  mealSaves: Pending["meals"];
  /**
   * Saves a night's sleep (`bed` and `wake` for a move; a reset goes back to Orbit's time), queued
   * per night: drawn at once, toasted with `text` and Undo; a failure puts the night back.
   */
  sleep(
    change: { action: "move"; bed: number; wake: number } | { action: "reset" },
    input: { night: LocalDate },
    text: string,
  ): void;
  /** Unsaved sleep changes, for `withSleepSaves`. */
  sleepSaves: Pending["sleeps"];
  /**
   * Saves an Ask Orbit tap's writes in order (`steps`, as the existing actions take them): toasted
   * with `text` and one Undo for all of them. Nothing is drawn until the page refreshes. `keys` are
   * the items it writes (`itemQueueKey`): their saves wait for it, and a later one stales its Undo.
   * A failure has no Retry (the answer's button is the retry): "partial" when some writes stayed.
   * `onUndone` runs once the toast's Undo of it has saved, so the answer can offer its taps again.
   */
  batch(
    steps: BatchStep[],
    text: string,
    keys: string[],
    onUndone?: () => void,
  ): Promise<BatchOutcome>;
  /** A toast with no Undo, for something refused ("That runs past midnight."). */
  notify(text: string): void;
  /** The add bar's proposal, shown as a ghost on the calendar; null when there is none. */
  proposal: AddProposal | null;
  propose(proposal: AddProposal | null): void;
  /**
   * Counts changes to the calendar: every saved change and Undo, and `calendarChanged`, except an
   * Ask Orbit tap and its Undo. A live answer freezes when it moves past the one it arrived at.
   */
  revision: number;
  /** The calendar changed other than through a save here (a sync brought changes). */
  calendarChanged(): void;
  /** An open Ask Orbit answer's proposed blocks, shown as ghosts like the proposal. */
  previews: Previews;
  showPreviews(previews: Previews): void;
  /** Where Enter would put the add bar's draft; it writes nothing. */
  previewAdd: EditorActions["previewAdd"];
  /** Tasks a schedule, done or delete save is taking out of their list, until a list shows it. */
  hiddenTasks: ReadonlySet<TaskId>;
  zone: TimeZoneId;
  areas: readonly LifeArea[];
  /** New weekly rules' week start, from the profile. */
  weekStart: Weekday;
}

export type BatchOutcome = "saved" | "failed" | "partial";

interface ViewContext {
  zone: TimeZoneId;
  areas: readonly LifeArea[];
}

const EditorContext = createContext<
  | (Editor & {
      setView: Dispatch<SetStateAction<ViewContext>>;
      /** `hiddenTasks` for a list read at `asOf`: not those saved by then. */
      hiddenAt(asOf: number): ReadonlySet<TaskId>;
    })
  | null
>(null);

/** A save before it has an id (distributes over the union, unlike Omit). */
type NewSave = { [Op in Save["op"]]: Omit<Extract<Save, { op: Op }>, "id" | "failed"> }[Save["op"]];

const PHONE = "(max-width: 760px)";

const DONE_TEXT = { create: "Event added", update: "Event updated", delete: "Event deleted" };
const SCOPE_TEXT: Record<"update" | "delete", Record<Scope, string>> = {
  update: {
    this: "Event updated",
    following: "This and following events updated",
    all: "All events updated",
  },
  delete: {
    this: "Event deleted",
    following: "This and following events deleted",
    all: "All events deleted",
  },
};

/** The scope question on screen, and what a choice does. */
interface Question {
  ask: ScopeAsk;
  choose(scope: Scope): void;
  cancel?(): void;
}

interface EditorState {
  open: Open | null;
  draft: Draft | null;
  before: Draft | null;
}
const CLOSED: EditorState = { open: null, draft: null, before: null };

/**
 * The open event, its draft, saves still in flight and the toast. It lives in the app layout,
 * above the routes, so a save started by a navigation finishes and its toast still shows.
 * Closing saves: ✕, Escape, opening another event, or a route or search-param change.
 */
export function EditorProvider({
  actions,
  weekStartsOn = "monday",
  children,
}: {
  actions: EditorActions;
  weekStartsOn?: "monday" | "sunday";
  children: ReactNode;
}) {
  const [view, setView] = useState<ViewContext>({ zone: "UTC" as TimeZoneId, areas: [] });
  const [editor, setEditorState] = useState<EditorState>(CLOSED);
  const [notice, setNotice] = useState<{ id: number; text: string } | null>(null);
  const [proposal, propose] = useState<AddProposal | null>(null);
  const [previews, showPreviews] = useState<Previews>(NO_PREVIEWS);
  const [revision, setRevision] = useState(0);
  const calendarChanged = useCallback(() => setRevision((r) => r + 1), []);
  const [state, dispatch] = useReducer(savesReducer, {
    saves: [],
    done: null,
    asOf: Number.NEGATIVE_INFINITY,
    undoFailed: false,
  });
  // The current editor for handlers: a second close in the same tick must not save twice.
  const current = useRef<EditorState>(CLOSED);
  // While a scope question is open, nothing else closes, saves or opens an editor.
  const [question, setQuestionState] = useState<Question | null>(null);
  const asking = useRef<Question | null>(null);
  // A choice closes the card: focus goes to its opener once the dialog's focus trap is gone.
  const refocus = useRef(false);
  const opener = useRef<HTMLElement | null>(null);
  const ids = useRef(0);
  /** Per item key, its last save: the next one waits for it. */
  const queue = useRef(new Map<string, Promise<unknown>>());
  /**
   * Per batch save id, what to tell its answer when its Undo has saved.
   * shortcut: an entry whose Undo went stale stays until reload (a closure each), prune if it grows.
   */
  const onUndone = useRef(new Map<number, () => void>());
  const { zone, areas } = view;
  const pending = useMemo(() => pendingOf(state.saves), [state.saves]);
  // Stable while the saves are, so usePendingDays can keep its days.
  const withPending = useCallback(
    (days: readonly CalendarDay[], asOf = state.asOf) =>
      applyPending(
        days,
        asOf > state.asOf
          ? pendingOf(state.saves.filter((s) => s.savedAt === undefined || s.savedAt > asOf))
          : pending,
        zone,
      ),
    [state.asOf, state.saves, pending, zone],
  );
  const hiddenTasks = useMemo(() => hiddenTasksOf(state.saves), [state.saves]);
  const hiddenAt = useCallback(
    (asOf: number) =>
      asOf > state.asOf
        ? hiddenTasksOf(state.saves.filter((s) => s.savedAt === undefined || s.savedAt > asOf))
        : hiddenTasks,
    [state.asOf, state.saves, hiddenTasks],
  );

  const setEditor = (next: EditorState) => {
    current.current = next;
    setEditorState(next);
  };
  const setQuestion = (next: Question | null) => {
    asking.current = next;
    setQuestionState(next);
  };
  /** Runs `then(scope)` at once for a one-off; for a repeating item, once the user picks a scope. */
  function withScope(item: CalendarItem, ask: ScopeAsk, then: (scope?: Scope) => void) {
    if (item.repeat === null) return then();
    setQuestion({
      ask,
      choose(scope) {
        setQuestion(null);
        refocus.current = true;
        then(scope);
      },
    });
  }

  async function run(save: Save): Promise<{ ok: boolean; partial?: true }> {
    setNotice(null); // a newer save's toast covers it: it mustn't come back once that one goes
    dispatch({ type: "start", save });
    const send = (
      save.op === "undo"
        ? "meal" in save.input
          ? actions.undoMeal
          : "night" in save.input
            ? actions.undoSleep
            : save.input.kind === "batch"
              ? actions.undoBatch
              : save.input.kind.startsWith("task_")
                ? actions.undoTask
                : actions.undo
        : save.op === "task"
          ? actions[save.action]
          : save.op === "meal"
            ? actions[`${save.action}Meal`]
            : save.op === "sleep"
              ? actions[`${save.action}Sleep`]
              : actions[save.op]
    ) as (input: unknown) => Promise<
      | ActionResult<{
          id?: string;
          title?: string;
          start?: Instant | null;
          eventId?: string | null;
          undo?: Undo | TaskUndo | MealUndo | SleepUndo | BatchUndo;
        }>
      | { ok: false; partial: true }
    >;
    // One save of an item at a time: they reach the server in order, and two can't race to
    // make the same exception of a repeating event.
    // A batch (and its Undo) waits in the queue of every item it writes.
    const key = keyOf(save);
    const keys = [...new Set([key, ...("keys" in save ? (save.keys ?? []) : [])])];
    const before = keys.flatMap((k) => queue.current.get(k) ?? []);
    const sent: Promise<Awaited<ReturnType<typeof send>> | { ok: false }> = (
      before.length > 0 ? Promise.all(before).then(() => send(save.input)) : send(save.input)
    ).catch(() => ({ ok: false as const }));
    for (const k of keys) queue.current.set(k, sent);
    const result = await sent;
    for (const k of keys) if (queue.current.get(k) === sent) queue.current.delete(k);
    if (!result.ok && save.op === "batch") {
      // No Retry: the answer offers its button again, and a partial one must not be sent twice.
      dispatch({ type: "drop", id: save.id });
      const partial = "partial" in result;
      setNotice({
        id: ++ids.current,
        text: partial ? "Couldn't save all of it. Check your calendar." : "Couldn't save",
      });
      return result;
    }
    if (!result.ok) {
      dispatch({ type: save.op === "undo" ? "undoFailed" : "fail", id: save.id });
      return result;
    }
    const given: TaskText | undefined = "text" in save ? save.text : undefined;
    const toastText =
      typeof given === "function"
        ? given({ title: result.title ?? "", start: result.start ?? null })
        : given;
    const { id, eventId } = result;
    // A new event's (or block's) later saves use its server key (calendar.ts), not the overlay's;
    // an added task's, its id. A bar add with a block is keyed by both, like a schedule.
    const savedKey = !id
      ? key
      : save.op !== "task"
        ? `event:${id}`
        : eventId
          ? `event:${eventId}`
          : `task:${id}`;
    const taskKey = save.op === "schedule" ? key : eventId ? `task:${id}` : undefined;
    const done =
      save.op !== "undo" && result.undo
        ? {
            id: save.id,
            text: toastText || DONE_TEXT[save.op as keyof typeof DONE_TEXT],
            undo: result.undo,
            key: savedKey,
            ...(taskKey && { taskKey }),
            // The batch action always answers with a BatchUndo.
            ...(save.op === "batch" && { keys: batchKeys(save.keys, result.undo as BatchUndo) }),
          }
        : null;
    // Filed in the Inbox, or re-planned to another slot: the block drawn at the sent start is wrong.
    const unplaced =
      save.op === "task" &&
      save.item !== null &&
      result.start !== (save.input as TaskInputs["addFromBar"]).start;
    dispatch({ type: "succeed", id: save.id, done, savedAt: result.savedAt, unplaced });
    // An Ask tap and its Undo are the answer's own changes: it stays live through them.
    const ask =
      save.op === "batch" ||
      (save.op === "undo" && "kind" in save.input && save.input.kind === "batch");
    if (!ask) calendarChanged();
    return result;
  }
  const start = (save: NewSave) => void run({ ...save, id: ++ids.current, failed: false });

  /**
   * Takes the open editor (closing it) and saves its draft. A changed repeating event stays open
   * until the user picks a scope; `then` runs once it has closed.
   */
  function closeAndSave(then?: () => void) {
    const { open, draft, before } = current.current;
    if (!open || asking.current) return;
    const ref = open.item.ref;
    const patch = draft && before && !open.isNew ? patchOf(before, draft, zone) : null;
    if (patch && ref) {
      const { item } = open;
      // A new rule or an All day switch changes the series' shape: no "This event".
      const seriesOnly =
        (patch.timing !== undefined && patch.timing.kind !== item.timing.kind) ||
        (patch.rule !== undefined && patch.rule !== null);
      const repeatText =
        patch.rule === null
          ? "Event no longer repeats"
          : patch.rule && item.repeat === null
            ? "Event now repeats"
            : null;
      const save = (scope?: Scope) => {
        setEditor(CLOSED);
        then?.();
        start({
          op: "update",
          input: scope ? { target: ref, patch, scope } : { target: ref, patch },
          item,
          ...(repeatText ? { text: repeatText } : scope && { text: SCOPE_TEXT.update[scope] }),
        });
      };
      // Stopping a series (only an occurrence has a rule to stop) takes no scope.
      if (patch.rule === null) save();
      else withScope(item, { kind: "change", first: item.firstOfSeries, seriesOnly }, save);
      return;
    }
    setEditor(CLOSED);
    then?.();
    if (!draft || !open.isNew) return; // unchanged, or a due item (read-only)
    const input = newEventOf(draft, zone);
    if (input) start({ op: "create", input, item: withPatch(open.item, input) });
  }

  function openEditor(item: CalendarItem, isNew: boolean, draft: Draft | null, from: HTMLElement) {
    if (asking.current) return;
    closeAndSave();
    if (asking.current) return; // the open card asks first; this one doesn't open
    opener.current = from;
    // No floating card on a phone: the panel (a bottom sheet) instead.
    const phone = window.matchMedia?.(PHONE).matches;
    const mode = item.kind === "due" || phone ? "panel" : "card";
    setEditor({ open: { item, isNew, mode, from }, draft, before: draft });
  }

  const close = (which?: Open) => {
    const { open } = current.current;
    if (!open || (which && which !== open)) return;
    closeAndSave(() => opener.current?.focus());
  };

  const editorValue: Editor = {
    open: editor.open,
    draft: editor.draft,
    closeForDrag() {
      if (asking.current) return false;
      closeAndSave();
      return !asking.current;
    },
    select(item, from) {
      // A new event isn't editable until the server has it: an edit would have no id to target.
      if (
        state.saves.some(
          (s) =>
            (s.op === "create" || s.op === "schedule" || s.op === "task") &&
            s.item?.key === item.key,
        )
      )
        return;
      openEditor(item, false, item.kind === "due" ? null : draftFrom(item, zone), from);
    },
    createAt(date, minute, from, endMinute) {
      const draft =
        endMinute === undefined
          ? newDraft(date, minute, zone)
          : rangeDraft(date, minute, endMinute, zone);
      openEditor(blankItem(`new:${++ids.current}`, timingOf(draft, zone)), true, draft, from);
    },
    change(next) {
      const e = current.current;
      if (!e.open || !e.draft) return;
      const moved = { ...e.draft, ...next };
      const draft = {
        ...moved,
        rule: followStart(moved.rule, e.before?.rule ?? null, e.draft.startDate, moved.startDate),
      };
      setEditor({ ...e, draft });
    },
    showDetails() {
      const e = current.current;
      if (e.open) setEditor({ ...e, open: { ...e.open, mode: "panel" } });
    },
    close,
    remove() {
      const { open } = current.current;
      if (!open || asking.current) return;
      const { item, isNew } = open;
      const ref = isNew ? null : item.ref;
      const ask: ScopeAsk = { kind: "delete", first: item.firstOfSeries, seriesOnly: false };
      withScope(item, ask, (scope) => {
        setEditor(CLOSED);
        opener.current?.focus();
        if (!ref) return;
        // shortcut: an open Canvas task's block also says "Back in your Inbox" (the item has no
        // task source), until CalendarItem.task carries one.
        start({
          op: "delete",
          input: scope ? { target: ref, scope } : { target: ref },
          item,
          ...(scope
            ? { text: SCOPE_TEXT.delete[scope] }
            : item.task && { text: item.task.done ? "Unscheduled" : "Back in your Inbox" }),
        });
      });
    },
    answerArea(answer) {
      const e = current.current;
      const ref = e.open?.item.ref;
      if (!e.open || !e.draft || !e.before || !ref) return;
      const { item } = e.open;
      // Before and draft both: the answer is saved here, so closing doesn't save it again.
      setEditor({
        open: { ...e.open, item: { ...item, ...answer, areaGuess: null } },
        draft: { ...e.draft, ...answer },
        before: { ...e.before, ...answer },
      });
      const eventId = ref.kind === "event" ? ref.id : ref.seriesId;
      const named = answerNames(areas, [answer.lifeAreaId, ...answer.alsoLifeAreaIds]);
      void actions
        .answerArea({ eventId, ...answer })
        .catch(() => ({ ok: false as const }))
        .then((result) => {
          if (!result.ok) editorValue.notify("Couldn't save");
          else if (named) editorValue.notify(sortedText(item.title, named));
        });
    },
    reschedule(item, timing, text, forced) {
      if (asking.current) return false;
      closeAndSave();
      // A safety net: drags don't start while the card asks (closeForDrag), so no move gets here.
      if (asking.current) return false;
      const ref = item.ref;
      if (!ref) return false;
      const save = (scope?: Scope): NewSave => ({
        op: "update",
        input: scope
          ? { target: ref, patch: { timing }, scope }
          : { target: ref, patch: { timing } },
        item,
        text: text(scope ?? "this"),
      });
      if (item.repeat === null || forced) {
        start(save(item.repeat === null ? undefined : forced));
        return true;
      }
      // Drawn at its new place (FLIP slides to it) until the answer; Cancel slides it back.
      const id = ++ids.current;
      dispatch({ type: "hold", save: { ...save(), id, failed: false } });
      setQuestion({
        ask: {
          kind: "change",
          first: item.firstOfSeries,
          seriesOnly: timing.kind !== item.timing.kind,
        },
        // Not withScope: no card closed, so focus stays put (the opener may be off-screen).
        choose(scope) {
          setQuestion(null);
          void run({ ...save(scope), id, failed: false });
        },
        cancel: () => dispatch({ type: "unhold", id }),
      });
      return false;
    },
    addEvent(input, text) {
      start({
        op: "create",
        input,
        item: withPatch(blankItem(`new:${++ids.current}`, input.timing), input),
        text,
      });
    },
    withPending,
    refreshed: (asOf) => dispatch({ type: "refreshed", asOf }),
    schedule(task, at, text, replaces) {
      const end = canonicalInstant(Date.parse(at) + task.minutes * 60_000);
      // Drawn like a new event: a temporary key, no ref, so it can't be opened until saved.
      const item: CalendarItem = {
        ...blankItem(`new:${++ids.current}`, { kind: "timed", start: at, end }),
        title: task.title,
        lifeAreaId: task.lifeAreaId,
        task: { id: task.id, done: false, blockStart: at, missed: false },
      };
      const input = { taskId: task.id, start: at };
      start({ op: "schedule", input, item, text, ...(replaces && { replaces }) });
    },
    taskOp(action, input, taskId, text) {
      const at = action === "addFromBar" ? (input as TaskInputs["addFromBar"]).start : undefined;
      let item: CalendarItem | null = null;
      if (at) {
        // Title, length and area don't depend on the zone, so the editor's (UTC off a view) is fine.
        const draft = readAddText((input as TaskInputs["addFromBar"]).text, {
          now: canonicalInstant(Date.now()),
          zone,
          areas,
        });
        const end = canonicalInstant(Date.parse(at) + draft.minutes * 60_000);
        item = {
          ...blankItem(`new:${++ids.current}`, { kind: "timed", start: at, end }),
          title: draft.title,
          lifeAreaId: draft.lifeAreaId,
        };
      }
      start({ op: "task", action, input, taskId, text, item });
    },
    meal(action, input, text) {
      start({ op: "meal", action, input, item: null, text });
    },
    sleep(change, { night }, text) {
      const { action, ...times } = change;
      start({ op: "sleep", action, input: { night, ...times }, item: null, text });
    },
    async batch(steps, text, keys, undone) {
      const save = { op: "batch", input: { steps }, item: null, text, keys } as const;
      const id = ++ids.current;
      if (undone) onUndone.current.set(id, undone);
      const result = await run({ ...save, id, failed: false });
      if (!result.ok) onUndone.current.delete(id);
      return result.ok ? "saved" : result.partial ? "partial" : "failed";
    },
    mealSaves: pending.meals,
    sleepSaves: pending.sleeps,
    notify(text) {
      dispatch({ type: "hide" }); // the older success's Undo goes with its toast
      setNotice({ id: ++ids.current, text });
    },
    proposal,
    propose,
    revision,
    calendarChanged,
    previews,
    showPreviews,
    previewAdd: actions.previewAdd,
    hiddenTasks,
    zone,
    areas,
    weekStart: ruleWeekStart(weekStartsOn),
  };
  const focusOpener = useEffectEvent(() => {
    if (!refocus.current) return;
    refocus.current = false;
    opener.current?.focus();
  });
  useEffect(() => {
    if (!question) focusOpener();
  }, [question]);
  const onEscape = useEffectEvent((event: KeyboardEvent) => {
    // Not an Escape a Radix layer already took (the scope dialog cancelling its question).
    if (event.key === "Escape" && !event.defaultPrevented) close();
  });
  const isOpen = editor.open !== null;
  useEffect(() => {
    if (!isOpen) return;
    document.addEventListener("keydown", onEscape);
    return () => document.removeEventListener("keydown", onEscape);
  }, [isOpen]);

  async function retry() {
    for (const save of state.saves.filter((s) => s.failed)) await run(save);
  }
  const { done } = state;

  return (
    <EditorContext.Provider value={{ ...editorValue, setView, hiddenAt }}>
      <Suspense fallback={null}>
        <RouteWatcher onChange={closeAndSave} />
      </Suspense>
      {children}
      <Toast
        toast={
          state.saves.some((s) => s.failed)
            ? { kind: "failed" }
            : state.undoFailed
              ? { kind: "undoFailed" }
              : done
                ? { kind: "done", id: done.id, text: done.text }
                : notice && { kind: "notice", ...notice }
        }
        onUndo={() => {
          if (!done) return;
          dispatch({ type: "hide" });
          const undone = onUndone.current.get(done.id);
          onUndone.current.delete(done.id); // a failed Undo can't be retried: done is cleared
          const { undo: input, key, keys } = done;
          const id = ++ids.current;
          void run({ op: "undo", input, item: null, key, keys, id, failed: false }).then((r) => {
            if (r.ok) undone?.();
          });
        }}
        onHide={() => {
          setNotice(null);
          dispatch({ type: "hide" });
        }}
        onRetry={() => void retry()}
        onDismiss={() => dispatch({ type: "dismiss" })}
      />
      <ScopeDialog
        ask={question?.ask ?? null}
        onChoose={(scope) => question?.choose(scope)}
        onCancel={() => {
          question?.cancel?.();
          setQuestion(null);
        }}
      />
    </EditorContext.Provider>
  );
}

/** A new, unsaved event: drawn by the overlay until the server has it. */
function blankItem(key: string, timing: CalendarItem["timing"]): CalendarItem {
  return {
    key,
    task: null,
    kind: "event",
    title: "",
    timing,
    lifeAreaId: null,
    origin: null,
    sourceColor: null,
    location: null,
    notes: null,
    meetingLink: null,
    busy: true,
    ref: null,
    repeat: null,
    rule: null,
    firstOfSeries: false,
    alsoLifeAreaIds: [],
    areaGuess: null,
    overdue: false,
  };
}

/** Saves and closes on a route or search-param change (e.g. "next day" while a card is open). */
function RouteWatcher({ onChange }: { onChange: () => void }) {
  const key = `${usePathname()}?${useSearchParams().toString()}`;
  const last = useRef(key);
  const changed = useEffectEvent(onChange);
  useEffect(() => {
    if (last.current === key) return;
    last.current = key;
    changed();
  }, [key]);
  return null;
}

const noop = () => {};

/** Tells the editor the calendar changed; a no-op outside one (a page without the editor). */
export function useCalendarChanged(): () => void {
  return useContext(EditorContext)?.calendarChanged ?? noop;
}

export function useEditor(): Editor {
  const editor = useContext(EditorContext);
  if (!editor) throw new Error("useEditor needs an EditorProvider above it");
  return editor;
}

/**
 * The server's `days` (read at `asOf`) with unsaved and just-saved changes shown over them. A save
 * leaves the overlay once a view shows days read after its write, so the old layout never shows.
 */
export function usePendingDays(days: readonly CalendarDay[], asOf: number): CalendarDay[] {
  const { withPending, refreshed } = useEditor();
  const report = useEffectEvent(() => refreshed(asOf));
  // Before paint: a create's overlay and its server copy never show together.
  useLayoutEffect(() => report(), [asOf]);
  // Filtered while rendering too: the effect runs after child layout effects (useFlip) that would
  // otherwise see a create's overlay beside its server copy for one commit.
  // The same days and saves give the same days back, so useFlip measures nothing.
  return useMemo(() => withPending(days, asOf), [withPending, days, asOf]);
}

/**
 * `list` (read at `asOf`) without the tasks a save is taking out of it, until a list read after the
 * save shows it; like `usePendingDays`, it reports `asOf`.
 */
export function useTaskList<T extends { id: TaskId }>(list: readonly T[], asOf: number): T[] {
  const editor = useContext(EditorContext);
  if (!editor) throw new Error("useTaskList needs an EditorProvider above it");
  const { hiddenAt, refreshed } = editor;
  const report = useEffectEvent(() => refreshed(asOf));
  useLayoutEffect(() => report(), [asOf]);
  return useMemo(() => {
    const hidden = hiddenAt(asOf);
    return list.filter((task) => !hidden.has(task.id));
  }, [hiddenAt, list, asOf]);
}

/** Views call this so the layout-level provider knows the profile zone and areas. */
export function useEditorContext(zone: TimeZoneId, areas: readonly LifeArea[]): void {
  const setView = useContext(EditorContext)?.setView;
  useEffect(() => {
    setView?.((prev) => (prev.zone === zone && prev.areas === areas ? prev : { zone, areas }));
  }, [setView, zone, areas]);
}
