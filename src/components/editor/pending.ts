import {
  addDays,
  type CalendarDay,
  type CalendarItem,
  type EventPatch,
  type EventRef,
  type Undo,
} from "@/modules/events/domain";
import { localMidnightInstant, rangesOverlap, type TimeZoneId } from "@/modules/shared/domain";

/**
 * One save: in flight, failed and waiting for Retry or Dismiss, or saved (`savedAt`, the server's
 * time after the write) and still shown until a view shows server days read after it, so the old
 * layout never shows in between.
 */
export type Save = { id: number; failed: boolean; savedAt?: number } & (
  | {
      op: "update";
      input: { target: EventRef; patch: EventPatch };
      item: CalendarItem;
      /** Toast text; the default is "Event updated". */
      text?: string;
    }
  | { op: "delete"; input: { target: EventRef }; item: CalendarItem }
  /** `item` is the new event, shown until the server has it. */
  | { op: "create"; input: EventPatch; item: CalendarItem }
  | { op: "undo"; input: Undo; item: null }
);

export interface Saves {
  saves: Save[];
  done: { id: number; text: string; undo: Undo } | null;
  /** The server's time when the newest days a view showed were read. */
  asOf: number;
}

export type SaveEvent =
  | { type: "start"; save: Save }
  | { type: "succeed"; id: number; done: Saves["done"]; savedAt: number }
  /** A view shows server days read at `asOf`: saves written by then are in them. */
  | { type: "refreshed"; asOf: number }
  | { type: "fail"; id: number }
  | { type: "dismiss" }
  | { type: "hide" };

export function savesReducer(state: Saves, event: SaveEvent): Saves {
  const { saves } = state;
  switch (event.type) {
    case "start": {
      const save = { ...event.save, failed: false };
      if (saves.some((s) => s.id === save.id)) {
        return { ...state, saves: saves.map((s) => (s.id === save.id ? save : s)) };
      }
      return { ...state, saves: [...withoutCovered(saves, save), save] };
    }
    case "succeed": {
      // A success toast never replaces a failure toast.
      const failing = saves.some((s) => s.failed);
      // Days already shown that were read after the write hold it: nothing left to show over them.
      const shown = event.savedAt <= state.asOf;
      return {
        ...state,
        saves: shown
          ? saves.filter((s) => s.id !== event.id)
          : saves.map((s) => (s.id === event.id ? { ...s, savedAt: event.savedAt } : s)),
        done: failing ? state.done : (event.done ?? state.done),
      };
    }
    case "refreshed": {
      const asOf = Math.max(state.asOf, event.asOf);
      const kept = saves.filter((s) => s.savedAt === undefined || s.savedAt > asOf);
      if (asOf === state.asOf && kept.length === saves.length) return state;
      return { ...state, asOf, saves: kept };
    }
    case "fail":
      return {
        ...state,
        saves: saves.map((s) => (s.id === event.id ? { ...s, failed: true } : s)),
        done: null,
      };
    case "dismiss":
      return { ...state, saves: saves.filter((s) => !s.failed), done: null };
    case "hide":
      return { ...state, done: null };
  }
}

/**
 * Earlier updates of the same item lose the fields a newer save sets (all of them for a delete),
 * so neither their overlay nor a Retry ever writes an older value over a newer one.
 */
function withoutCovered(saves: readonly Save[], next: Save): Save[] {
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
}

export function pendingOf(saves: readonly Save[]): Pending {
  const pending: Pending = { updated: new Map(), deleted: new Set(), created: [] };
  for (const s of saves) {
    if (s.op === "update") {
      pending.updated.set(s.item.key, { ...pending.updated.get(s.item.key), ...s.input.patch });
    } else if (s.op === "delete") pending.deleted.add(s.item.key);
    else if (s.op === "create") pending.created.push(s.item);
  }
  return pending;
}

/** The item as it will be once `patch` is saved. */
export function withPatch(item: CalendarItem, patch: EventPatch): CalendarItem {
  const next = { ...item };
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
  const { updated, deleted, created } = pending;
  if (updated.size === 0 && deleted.size === 0 && created.length === 0)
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
