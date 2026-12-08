"use client";

import {
  Suspense,
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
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
  createEventAction,
  deleteEventAction,
  undoEventAction,
  updateEventAction,
} from "@/app/(app)/event-action";
import type { CalendarDay, CalendarItem, Undo } from "@/modules/events/domain";
import type { LifeArea } from "@/modules/life-areas/domain";
import type { LocalDate, TimeZoneId } from "@/modules/shared/domain";
import {
  draftFrom,
  newDraft,
  newEventOf,
  patchOf,
  timingOf,
  withTitleArea,
  type Draft,
} from "./draft";
import { applyPending, withPatch, type Pending } from "./pending";
import { Toast } from "./toast";

export interface EditorActions {
  create: typeof createEventAction;
  update: typeof updateEventAction;
  delete: typeof deleteEventAction;
  undo: typeof undoEventAction;
}

interface Open {
  item: CalendarItem;
  isNew: boolean;
  mode: "card" | "panel";
}

export interface Editor {
  open: Open | null;
  draft: Draft | null;
  select(item: CalendarItem, from: HTMLElement): void;
  createAt(date: LocalDate, minute: number, from: HTMLElement): void;
  change(next: Partial<Draft>): void;
  showDetails(): void;
  close(): void;
  remove(): void;
  withPending(days: readonly CalendarDay[]): CalendarDay[];
  zone: TimeZoneId;
  areas: readonly LifeArea[];
}

interface ViewContext {
  zone: TimeZoneId;
  areas: readonly LifeArea[];
}

const EditorContext = createContext<
  (Editor & { setView: Dispatch<SetStateAction<ViewContext>> }) | null
>(null);

type Op = keyof EditorActions;
/** One save: in flight, or failed and waiting for Retry or Dismiss. `item` is its overlay. */
interface Save {
  id: number;
  op: Op;
  input: unknown;
  item: CalendarItem | null;
  failed: boolean;
}
interface Saves {
  saves: Save[];
  done: { id: number; text: string; undo: Undo } | null;
}
type SaveEvent =
  | { type: "start"; save: Save }
  | { type: "succeed"; id: number; done: Saves["done"] }
  | { type: "fail"; id: number }
  | { type: "dismiss" }
  | { type: "hide" };

function savesReducer(state: Saves, event: SaveEvent): Saves {
  const { saves } = state;
  switch (event.type) {
    case "start": {
      const save = { ...event.save, failed: false };
      const retried = saves.some((s) => s.id === save.id);
      return {
        ...state,
        saves: retried ? saves.map((s) => (s.id === save.id ? save : s)) : [...saves, save],
      };
    }
    case "succeed": {
      const rest = saves.filter((s) => s.id !== event.id);
      // A success toast never replaces a failure toast.
      const failing = rest.some((s) => s.failed);
      return { saves: rest, done: failing ? state.done : (event.done ?? state.done) };
    }
    case "fail":
      return {
        saves: saves.map((s) => (s.id === event.id ? { ...s, failed: true } : s)),
        done: null,
      };
    case "dismiss":
      return { saves: saves.filter((s) => !s.failed), done: null };
    case "hide":
      return { ...state, done: null };
  }
}

const DONE_TEXT = { create: "Event added", update: "Event updated", delete: "Event deleted" };

function pendingOf(saves: readonly Save[]): Pending {
  const pending: Pending = { updated: new Map(), deleted: new Set(), created: [] };
  for (const { op, item } of saves) {
    if (!item) continue;
    if (op === "update") pending.updated.set(item.key, item);
    else if (op === "delete") pending.deleted.add(item.key);
    else if (op === "create") pending.created.push(item);
  }
  return pending;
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
  children,
}: {
  actions: EditorActions;
  children: ReactNode;
}) {
  const [view, setView] = useState<ViewContext>({ zone: "UTC" as TimeZoneId, areas: [] });
  const [editor, setEditorState] = useState<EditorState>(CLOSED);
  const [state, dispatch] = useReducer(savesReducer, { saves: [], done: null });
  // The current editor for handlers: a second close in the same tick must not save twice.
  const current = useRef<EditorState>(CLOSED);
  const opener = useRef<HTMLElement | null>(null);
  const ids = useRef(0);
  const { zone, areas } = view;
  const pending = useMemo(() => pendingOf(state.saves), [state.saves]);

  const setEditor = (next: EditorState) => {
    current.current = next;
    setEditorState(next);
  };

  async function run(save: Save) {
    dispatch({ type: "start", save });
    const result = await (actions[save.op] as (input: unknown) => ReturnType<EditorActions[Op]>)(
      save.input,
    ).catch(() => ({ ok: false as const }));
    if (!result.ok) return dispatch({ type: "fail", id: save.id });
    const done =
      save.op !== "undo" && "undo" in result
        ? { id: save.id, text: DONE_TEXT[save.op], undo: result.undo }
        : null;
    dispatch({ type: "succeed", id: save.id, done });
  }
  const start = (op: Op, input: unknown, item: CalendarItem | null) =>
    void run({ id: ++ids.current, op, input, item, failed: false });

  /** Takes the open editor (closing it) and saves its draft. */
  function closeAndSave() {
    const { open, draft, before } = current.current;
    if (!open) return;
    setEditor(CLOSED);
    if (!draft || !before) return; // a due item: read-only
    if (open.isNew) {
      const input = newEventOf(draft, zone);
      if (input) start("create", input, withPatch(open.item, input));
      return;
    }
    const patch = patchOf(before, draft, zone);
    if (patch && open.item.ref) {
      start("update", { target: open.item.ref, patch }, withPatch(open.item, patch));
    }
  }

  function openEditor(item: CalendarItem, isNew: boolean, draft: Draft | null, from: HTMLElement) {
    closeAndSave();
    opener.current = from;
    const mode = item.kind === "due" ? "panel" : "card";
    setEditor({ open: { item, isNew, mode }, draft, before: draft });
  }

  const close = () => {
    if (!current.current.open) return;
    closeAndSave();
    opener.current?.focus();
  };

  const editorValue: Editor = {
    open: editor.open,
    draft: editor.draft,
    select: (item, from) =>
      openEditor(item, false, item.kind === "due" ? null : draftFrom(item, zone), from),
    createAt(date, minute, from) {
      const draft = newDraft(date, minute, zone);
      const item: CalendarItem = {
        key: `new:${++ids.current}`,
        kind: "event",
        title: "",
        timing: timingOf(draft, zone),
        lifeAreaId: null,
        origin: null,
        sourceColor: null,
        location: null,
        notes: null,
        meetingLink: null,
        busy: true,
        ref: null,
        repeat: null,
        overdue: false,
      };
      openEditor(item, true, draft, from);
    },
    change(next) {
      const e = current.current;
      if (!e.open || !e.draft) return;
      const draft = { ...e.draft, ...next };
      setEditor({ ...e, draft: e.open.isNew ? withTitleArea(draft, areas) : draft });
    },
    showDetails() {
      const e = current.current;
      if (e.open) setEditor({ ...e, open: { ...e.open, mode: "panel" } });
    },
    close,
    remove() {
      const { open } = current.current;
      if (!open) return;
      setEditor(CLOSED);
      opener.current?.focus();
      if (!open.isNew && open.item.ref) start("delete", { target: open.item.ref }, open.item);
    },
    withPending: (days) => applyPending(days, pending, zone),
    zone,
    areas,
  };
  const onEscape = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === "Escape") close();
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
    <EditorContext.Provider value={{ ...editorValue, setView }}>
      <Suspense fallback={null}>
        <RouteWatcher onChange={closeAndSave} />
      </Suspense>
      {children}
      <Toast
        toast={
          state.saves.some((s) => s.failed)
            ? { kind: "failed" }
            : done && { kind: "done", id: done.id, text: done.text }
        }
        onUndo={() => {
          if (!done) return;
          dispatch({ type: "hide" });
          start("undo", done.undo, null);
        }}
        onHide={() => dispatch({ type: "hide" })}
        onRetry={() => void retry()}
        onDismiss={() => dispatch({ type: "dismiss" })}
      />
    </EditorContext.Provider>
  );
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

export function useEditor(): Editor {
  const editor = useContext(EditorContext);
  if (!editor) throw new Error("useEditor needs an EditorProvider above it");
  return editor;
}

/** Views call this so the layout-level provider knows the profile zone and areas. */
export function useEditorContext(zone: TimeZoneId, areas: readonly LifeArea[]): void {
  const setView = useContext(EditorContext)?.setView;
  useEffect(() => {
    setView?.((prev) => (prev.zone === zone && prev.areas === areas ? prev : { zone, areas }));
  }, [setView, zone, areas]);
}
