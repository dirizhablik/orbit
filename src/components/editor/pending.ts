import {
  addDays,
  type CalendarDay,
  type CalendarItem,
  type EventPatch,
  type EventRef,
  type Scope,
  type Undo,
} from "@/modules/events/domain";
import {
  localMidnightInstant,
  rangesOverlap,
  type Instant,
  type LifeAreaId,
  type LocalDate,
  type TaskId,
  type TimeZoneId,
} from "@/modules/shared/domain";
import type { TaskPatch, TaskUndo } from "@/modules/tasks/domain";
import type { BatchStep, BatchUndo } from "@/app/(app)/ask-action";
import type { MealUndo, SleepUndo } from "@/modules/basics/application";
import {
  overrideAfter,
  type BasicOverride,
  type MealChange,
  type MealName,
  type SleepOverride,
} from "@/modules/basics/domain";

/**
 * A task save's toast: fixed, or from the action's result (an add's title is derived there, and a
 * bar add's start, null when it went to the Inbox).
 */
export type TaskText = string | ((result: { title: string; start: Instant | null }) => string);

/** Each task action's input, as its server action takes it. */
export interface TaskInputs {
  /** `lifeAreaId`: a given area (an Ask Orbit follow-up's event's); without one, the text's guess. */
  addTask: { text: string; lifeAreaId?: LifeAreaId | null };
  updateTask: { taskId: TaskId; patch: TaskPatch };
  setTaskDone: { taskId: TaskId; done: boolean };
  deleteTask: { taskId: TaskId };
  addFromBar: { text: string; start?: Instant };
}
export type TaskAction = keyof TaskInputs;

/** A meal card or drag change, as its server action takes it (`minute` for a move). */
export type MealInput = { date: LocalDate; meal: MealName; minute?: number };

/** A sleep card or drag change, as its server action takes it (`bed`, `wake` for a move). */
export type SleepInput = { night: LocalDate; bed?: number; wake?: number };

/**
 * One save: in flight, failed and waiting for Retry or Dismiss, or saved (`savedAt`, the server's
 * time after the write) and still shown until a view shows server days read after it, so the old
 * layout never shows in between.
 */
export type Save = {
  id: number;
  failed: boolean;
  savedAt?: number;
  /** Views with newer server days shown since it saved. */
  refreshes?: number;
  /** Shown in the overlay but not sent: waiting for the user's answer (a drag's scope). */
  held?: true;
} & (
  | {
      op: "update";
      input: { target: EventRef; patch: EventPatch; scope?: Scope };
      item: CalendarItem;
      /** Toast text; the default is "Event updated". */
      text?: string;
    }
  | {
      op: "delete";
      input: { target: EventRef; scope?: Scope };
      item: CalendarItem;
      /** Toast text; the default is "Event deleted". */
      text?: string;
    }
  /** `item` is the new event, shown until the server has it; `text` toasts, "Event added" without. */
  | { op: "create"; input: EventPatch; item: CalendarItem; text?: string }
  /**
   * `item` is the task's new block, shown like a create until the server has it; `replaces` is a
   * missed task's old block, hidden meanwhile.
   */
  | {
      op: "schedule";
      input: { taskId: TaskId; start: Instant };
      item: CalendarItem;
      replaces?: string;
      text: string;
    }
  /**
   * `taskId` is null for an add: no id until the server answers. `item` is a bar add's block, given
   * a start: shown like a create until the server has it.
   */
  | {
      op: "task";
      action: TaskAction;
      input: TaskInputs[TaskAction];
      taskId: TaskId | null;
      text: TaskText;
      item: CalendarItem | null;
    }
  /** A meal's override: drawn at once by `withMealSaves`, and not while failed. */
  | { op: "meal"; action: MealChange["action"]; input: MealInput; item: null; text: string }
  /** A night's sleep override: drawn at once by `withSleepSaves`, and not while failed. */
  | { op: "sleep"; action: "move" | "reset"; input: SleepInput; item: null; text: string }
  /**
   * An Ask Orbit tap: several writes, one Undo. Nothing is drawn; the page refreshes when it saves.
   * `keys` are the items it writes (`itemQueueKey`): it waits in their queues, and saves of them
   * make its Undo stale.
   */
  | { op: "batch"; input: { steps: BatchStep[] }; item: null; text: string; keys: string[] }
  /**
   * `key` is the undone save's item, so the undo waits in that item's queue; a batch's Undo also
   * waits in its `keys`' queues.
   */
  | {
      op: "undo";
      input: Undo | TaskUndo | MealUndo | SleepUndo | BatchUndo;
      item: null;
      key: string;
      keys?: readonly string[];
    }
);

/**
 * The item a save writes to; for a repeating event, its series (`event:<seriesId>:<start>`), so
 * every save and Undo of one series is queued, and makes older Undos stale, together.
 */
export function keyOf(save: Save): string {
  if (save.op === "undo") return save.key;
  if (save.op === "schedule") return `task:${save.input.taskId}`;
  if (save.op === "task") return save.taskId ? `task:${save.taskId}` : `add:${save.id}`;
  if (save.op === "meal") return `meal:${save.input.date}:${save.input.meal}`;
  if (save.op === "sleep") return `sleep:${save.input.night}`;
  if (save.op === "batch") return `batch:${save.id}`;
  const { key, repeat } = save.item;
  return repeat === null ? key : `series:${key.split(":")[1]}`;
}

/**
 * `keyOf` for a calendar item known only by its key (an Ask Orbit answer's): an occurrence or
 * exception (`event:<seriesId>:<start>`) is queued with its series.
 */
export function itemQueueKey(key: string): string {
  const [kind, id, start] = key.split(":");
  return start === undefined ? key : `${kind === "event" ? "series" : kind}:${id}`;
}

/**
 * A saved batch's keys: those it was given, plus what its Undo would delete (a created event, an
 * added task), so a later save of those makes the Undo stale too.
 */
export function batchKeys(given: readonly string[], undo: BatchUndo): string[] {
  const made = undo.steps.flatMap((step) => {
    if ("event" in step) return step.event.kind === "delete" ? [`event:${step.event.eventId}`] : [];
    if ("task" in step) return "taskId" in step.task ? [`task:${step.task.taskId}`] : [];
    return [];
  });
  return [...new Set([...given, ...made])];
}

export interface Saves {
  saves: Save[];
  /**
   * The last success's Undo; `key` is its item. A schedule's `taskKey` is its task: a later op on
   * the task makes the Undo stale too, and a batch's `keys` are every item it wrote.
   */
  done: {
    id: number;
    text: string;
    undo: Undo | TaskUndo | MealUndo | SleepUndo | BatchUndo;
    key: string;
    taskKey?: string;
    keys?: readonly string[];
  } | null;
  /** An Undo failed: "Couldn't undo" shows until dismissed or a newer success. */
  undoFailed: boolean;
  /** The server's time when the newest days a view showed were read. */
  asOf: number;
}

export type SaveEvent =
  | { type: "start"; save: Save }
  /**
   * Like start, but only shown: it strips nothing and stales no Undo, so unhold leaves no trace.
   * A start with its id later sends it as a new save.
   */
  | { type: "hold"; save: Save }
  | { type: "unhold"; id: number }
  /** A failed save with no Retry (an Ask Orbit tap): it goes. */
  | { type: "drop"; id: number }
  /** `unplaced`: a bar add the server filed in the Inbox or at another start, so its block is wrong. */
  | { type: "succeed"; id: number; done: Saves["done"]; savedAt: number; unplaced?: boolean }
  /** A view shows server days read at `asOf`: saves written by then are in them. */
  | { type: "refreshed"; asOf: number }
  | { type: "fail"; id: number }
  /** An Undo failed: nothing changed, so it is dropped, not kept for Retry. */
  | { type: "undoFailed"; id: number }
  | { type: "dismiss" }
  | { type: "hide" };

export function savesReducer(state: Saves, event: SaveEvent): Saves {
  const { saves } = state;
  switch (event.type) {
    case "start": {
      const save = { ...event.save, failed: false };
      const same = saves.find((s) => s.id === save.id);
      // A retry keeps its place; a held save, once answered, starts as a new save.
      if (same && !same.held) {
        return { ...state, saves: saves.map((s) => (s.id === save.id ? save : s)) };
      }
      const others = saves.filter((s) => s.id !== save.id);
      return {
        ...state,
        saves: [...withoutCovered(others, save), save],
        // A newer save of the item makes its Undo stale: undoing it would write over the newer one.
        done: state.done && writes(save, state.done) ? null : state.done,
      };
    }
    case "hold":
      return { ...state, saves: [...saves, { ...event.save, held: true }] };
    case "unhold":
    case "drop":
      return { ...state, saves: saves.filter((s) => s.id !== event.id) };
    case "succeed": {
      // A success toast never replaces a failure toast.
      const failing = saves.some((s) => s.failed);
      // Nor does an Undo that a newer save of the same item already made stale (a held one hasn't).
      const { done } = event;
      const stale =
        done !== null && saves.some((s) => !s.held && s.id > event.id && writes(s, done));
      // Days already shown that were read after the write hold it: nothing left to show over them.
      const shown = event.unplaced || event.savedAt <= state.asOf;
      // An undone meal or sleep change (the newest saved one of its item: a newer save stales the
      // Undo): the days shown were read before it, so its overlay goes and older ones show again.
      const undo = saves.find((s) => s.id === event.id && s.op === "undo");
      const undoneId = Math.max(
        ...saves
          .filter(
            (s) =>
              undo !== undefined &&
              isBasic(s) &&
              s.savedAt !== undefined &&
              s.id < undo.id &&
              keyOf(s) === keyOf(undo),
          )
          .map((s) => s.id),
      );
      const undone = (s: Save) => s.id === undoneId;
      return {
        ...state,
        saves: shown
          ? saves.filter((s) => s.id !== event.id && !undone(s))
          : saves.flatMap((s) =>
              undone(s) ? [] : [s.id === event.id ? { ...s, savedAt: event.savedAt } : s],
            ),
        done: failing || stale ? state.done : (event.done ?? state.done),
        undoFailed: state.undoFailed && (failing || stale || event.done === null),
      };
    }
    case "refreshed": {
      if (event.asOf <= state.asOf) return state;
      const { asOf } = event;
      return {
        ...state,
        asOf,
        saves: saves.flatMap((s) => {
          if (s.savedAt === undefined) return [s];
          if (s.savedAt <= asOf) return [];
          // Two servers' clocks can disagree, so a save is never shown past the second refresh after
          // it: only a read that began before the write can arrive between, and that rarely twice.
          const refreshes = (s.refreshes ?? 0) + 1;
          return refreshes < 2 ? [{ ...s, refreshes }] : [];
        }),
      };
    }
    case "fail": {
      // A meal or sleep change with a newer one of the same meal or night already started: Retry
      // would write the older time over it, so it's dropped.
      const failed = saves.find((s) => s.id === event.id);
      const covered =
        failed !== undefined &&
        isBasic(failed) &&
        saves.some((s) => s.id > failed.id && s.op === failed.op && keyOf(s) === keyOf(failed));
      if (covered) return { ...state, saves: saves.filter((s) => s.id !== event.id) };
      return {
        ...state,
        saves: saves.map((s) => (s.id === event.id ? { ...s, failed: true } : s)),
        done: null,
      };
    }
    case "undoFailed":
      return {
        ...state,
        saves: saves.filter((s) => s.id !== event.id),
        done: null,
        undoFailed: true,
      };
    case "dismiss":
      return { ...state, saves: saves.filter((s) => !s.failed), done: null, undoFailed: false };
    case "hide":
      return { ...state, done: null };
  }
}

const isBasic = (s: Save) => s.op === "meal" || s.op === "sleep";

const isOf = (done: NonNullable<Saves["done"]>, key: string) =>
  done.key === key || done.taskKey === key || (done.keys?.includes(key) ?? false);

/** Whether `save` writes an item `done` would undo: its own key, or any item a batch writes. */
const writes = (save: Save, done: NonNullable<Saves["done"]>) =>
  [keyOf(save), ...(save.op === "batch" ? save.keys : [])].some((k) => isOf(done, k));

/**
 * Earlier updates of the same item lose the fields a newer save sets (all of them for a delete),
 * and a meal or sleep change drops an earlier failed one of the same meal or night (in-flight
 * ones are queued before it), so neither their overlay nor a Retry ever writes an older value
 * over a newer one.
 */
function withoutCovered(saves: readonly Save[], next: Save): Save[] {
  if (isBasic(next))
    return saves.filter((s) => !(s.op === next.op && s.failed && keyOf(s) === keyOf(next)));
  if (next.op !== "update" && next.op !== "delete") return [...saves];
  const covered = next.op === "update" ? Object.keys(next.input.patch) : null;
  return saves.flatMap((s) => {
    if (s.op !== "update" || s.item.key !== next.item.key) return [s];
    if (covered === null) return [];
    const patch = Object.fromEntries(
      Object.entries(s.input.patch).filter(([field]) => !covered.includes(field)),
    );
    return Object.keys(patch).length > 0 ? [{ ...s, input: { ...s.input, patch } }] : [];
  });
}

/** Saves still in flight (or failed), shown over the server's days so nothing flickers back. */
export interface Pending {
  /** Per item key, the patches still unsaved, merged in order. */
  updated: Map<string, EventPatch>;
  deleted: Set<string>;
  created: CalendarItem[];
  /** Tasks being scheduled, and their new start: a Due row reads "Working on it" at once. */
  scheduled: Map<TaskId, Instant>;
  /** Tasks being set done or deleted: their Due rows leave. */
  closed: Set<TaskId>;
  /** Meal changes in order; a failed one isn't drawn, so the meal goes back to the server's place. */
  meals: Extract<Save, { op: "meal" }>[];
  /** Sleep changes in order; a failed one isn't drawn, as meals. */
  sleeps: Extract<Save, { op: "sleep" }>[];
}

export function pendingOf(saves: readonly Save[]): Pending {
  const pending: Pending = {
    updated: new Map(),
    deleted: new Set(),
    created: [],
    scheduled: new Map(),
    closed: new Set(),
    meals: [],
    sleeps: [],
  };
  for (const s of saves) {
    if (closes(s) && s.taskId) pending.closed.add(s.taskId);
    if (s.op === "update") {
      pending.updated.set(s.item.key, { ...pending.updated.get(s.item.key), ...s.input.patch });
    } else if (s.op === "delete") pending.deleted.add(s.item.key);
    else if (s.op === "create") pending.created.push(s.item);
    else if (s.op === "task" && s.item) pending.created.push(s.item);
    else if (s.op === "meal" && !s.failed) pending.meals.push(s);
    else if (s.op === "sleep" && !s.failed) pending.sleeps.push(s);
    else if (s.op === "schedule") {
      pending.created.push(s.item);
      pending.scheduled.set(s.input.taskId, s.input.start);
      if (s.replaces) pending.deleted.add(s.replaces);
    }
  }
  return pending;
}

/** The item as it will be once `patch` is saved. */
export function withPatch(item: CalendarItem, patch: EventPatch): CalendarItem {
  const next = { ...item };
  // Areas the user sets aren't a guess; an also area left out goes, as on the server.
  if (patch.lifeAreaId !== undefined)
    Object.assign(next, { alsoLifeAreaId: null, areaGuess: null });
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined) Object.assign(next, { [key]: value });
  }
  return next;
}

/** The server's days with unsaved patches applied to their items, deletes hidden, creates added. */
export function applyPending(
  days: readonly CalendarDay[],
  pending: Pending,
  zone: TimeZoneId,
): CalendarDay[] {
  const { updated, deleted, created, scheduled, closed } = pending;
  if (updated.size + deleted.size + created.length + scheduled.size + closed.size === 0)
    return days as CalendarDay[];
  const server = new Map(
    days.flatMap((day) => [...day.allDay, ...day.timed]).map((i) => [i.key, i]),
  );
  const patched = [...updated].flatMap(([key, patch]) => {
    const item = server.get(key);
    return item ? [withPatch(item, patch)] : [];
  });
  const gone = (item: CalendarItem) => updated.has(item.key) || deleted.has(item.key);
  const added = [...patched, ...created].filter((item) => !deleted.has(item.key));

  return days.map((day) => {
    const range = {
      start: localMidnightInstant(day.date, zone),
      end: localMidnightInstant(addDays(day.date, 1), zone),
    };
    const next = {
      ...day,
      allDay: day.allDay.filter((item) => !gone(item)),
      timed: day.timed.filter((item) => !gone(item)),
      due: day.due.flatMap((item) => {
        const { task } = item;
        if (!task) return [item];
        if (closed.has(task.id)) return [];
        const at = scheduled.get(task.id);
        return at ? [{ ...item, task: { ...task, blockStart: at, missed: false } }] : [item];
      }),
    };
    for (const item of added) {
      const t = item.timing;
      if (t.kind === "due") continue;
      const itemRange =
        t.kind === "timed"
          ? t
          : {
              start: localMidnightInstant(t.startDate, zone),
              end: localMidnightInstant(t.endDate, zone),
            };
      if (rangesOverlap(itemRange, range))
        (t.kind === "timed" ? next.timed : next.allDay).push(item);
    }
    next.timed.sort((a, b) => Date.parse(startOf(a)) - Date.parse(startOf(b)));
    return next;
  });
}

const startOf = (item: CalendarItem) => (item.timing.kind === "timed" ? item.timing.start : "");

/**
 * The server's overrides with unsaved meal changes applied, by the server's own rule. Applying a
 * change the overrides already hold changes nothing, so a just-saved one can't flicker.
 */
export function withMealSaves(
  overrides: readonly BasicOverride[],
  saves: Pending["meals"],
): BasicOverride[] {
  let next = [...overrides];
  for (const { action, input } of saves) {
    const { date, meal, minute = 0 } = input;
    const previous = next.find((o) => o.date === date && o.meal === meal) ?? null;
    const row = overrideAfter(previous, action === "move" ? { action, minute } : { action });
    next = next.filter((o) => o !== previous);
    if (row) next.push({ date, meal, ...row });
  }
  return next;
}

/** The server's sleep overrides with unsaved changes applied: a move sets the night, a reset clears it. */
export function withSleepSaves(
  overrides: readonly SleepOverride[],
  saves: Pending["sleeps"],
): SleepOverride[] {
  let next = [...overrides];
  for (const { action, input } of saves) {
    const { night, bed, wake } = input;
    next = next.filter((o) => o.night !== night);
    if (action === "move" && bed !== undefined && wake !== undefined)
      next.push({ night, bed, wake });
  }
  return next;
}

/** Tasks a schedule, done or delete save is moving out of their list. */
export function hiddenTasksOf(saves: readonly Save[]): Set<TaskId> {
  const hidden = new Set<TaskId>();
  for (const s of saves) {
    if (s.op === "schedule") hidden.add(s.input.taskId);
    if (closes(s) && s.taskId) hidden.add(s.taskId);
  }
  return hidden;
}

/** A delete, or a done check: the task is closed once it saves. */
function closes(s: Save): s is Extract<Save, { op: "task" }> {
  return (
    s.op === "task" &&
    (s.action === "deleteTask" || (s.action === "setTaskDone" && "done" in s.input && s.input.done))
  );
}
