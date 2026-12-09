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
  createEventAction,
  deleteEventAction,
  undoEventAction,
  updateEventAction,
} from "@/app/(app)/event-action";
import type { CalendarDay, CalendarItem, TimingInput } from "@/modules/events/domain";
import type { LifeArea } from "@/modules/life-areas/domain";
import type { LocalDate, TimeZoneId } from "@/modules/shared/domain";
import {
  draftFrom,
  newDraft,
  rangeDraft,
  newEventOf,
  patchOf,
  timingOf,
  withTitleArea,
  type Draft,
} from "./draft";
import { applyPending, keyOf, pendingOf, savesReducer, withPatch, type Save } from "./pending";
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
  /** Saves and closes without returning focus: focusing the opener could scroll under a drag. */
  closeForDrag(): void;
  remove(): void;
  /** Saves any open editor, then saves `timing` for `item`; `text` is the success toast. */
  reschedule(item: CalendarItem, timing: TimingInput, text: string): void;
  /** `days` with pending saves over them; given `asOf`, not those the days already hold. */
  withPending(days: readonly CalendarDay[], asOf?: number): CalendarDay[];
  /** A view shows server days read at `asOf`; `usePendingDays` calls it. */
  refreshed(asOf: number): void;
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

/** A save before it has an id (distributes over the union, unlike Omit). */
type NewSave = { [Op in Save["op"]]: Omit<Extract<Save, { op: Op }>, "id" | "failed"> }[Save["op"]];

const PHONE = "(max-width: 760px)";

const DONE_TEXT = { create: "Event added", update: "Event updated", delete: "Event deleted" };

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
  const [state, dispatch] = useReducer(savesReducer, {
    saves: [],
    done: null,
    asOf: Number.NEGATIVE_INFINITY,
  });
  // The current editor for handlers: a second close in the same tick must not save twice.
  const current = useRef<EditorState>(CLOSED);
  const opener = useRef<HTMLElement | null>(null);
  const ids = useRef(0);
  /** Per item key, its last save: the next one waits for it. */
  const queue = useRef(new Map<string, Promise<unknown>>());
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

  const setEditor = (next: EditorState) => {
    current.current = next;
    setEditorState(next);
  };

  async function run(save: Save) {
    dispatch({ type: "start", save });
    const send = actions[save.op] as (input: unknown) => ReturnType<EditorActions[Save["op"]]>;
    // One save of an item at a time: they reach the server in order, and two can't race to
    // make the same exception of a repeating event.
    const key = keyOf(save);
    const before = queue.current.get(key);
    const sent: Promise<Awaited<ReturnType<typeof send>> | { ok: false }> = (
      before ? before.then(() => send(save.input)) : send(save.input)
    ).catch(() => ({ ok: false as const }));
    queue.current.set(key, sent);
    const result = await sent;
    if (queue.current.get(key) === sent) queue.current.delete(key);
    if (!result.ok) return dispatch({ type: "fail", id: save.id });
    const done =
      save.op !== "undo" && "undo" in result
        ? {
            id: save.id,
            text: (save.op === "update" && save.text) || DONE_TEXT[save.op],
            undo: result.undo,
            // A created event's later saves use its server key (calendar.ts), not the overlay's.
            key: "id" in result ? `event:${result.id}` : key,
          }
        : null;
    dispatch({ type: "succeed", id: save.id, done, savedAt: result.savedAt });
  }
  const start = (save: NewSave) => void run({ ...save, id: ++ids.current, failed: false });

  /** Takes the open editor (closing it) and saves its draft. */
  function closeAndSave() {
    const { open, draft, before } = current.current;
    if (!open) return;
    setEditor(CLOSED);
    if (!draft || !before) return; // a due item: read-only
    if (open.isNew) {
      const input = newEventOf(draft, zone);
      if (input) start({ op: "create", input, item: withPatch(open.item, input) });
      return;
    }
    const patch = patchOf(before, draft, zone);
    if (patch && open.item.ref) {
      start({ op: "update", input: { target: open.item.ref, patch }, item: open.item });
    }
  }

  function openEditor(item: CalendarItem, isNew: boolean, draft: Draft | null, from: HTMLElement) {
    closeAndSave();
    opener.current = from;
    // No floating card on a phone: the panel (a bottom sheet) instead.
    const phone = window.matchMedia?.(PHONE).matches;
    const mode = item.kind === "due" || phone ? "panel" : "card";
    setEditor({ open: { item, isNew, mode, from }, draft, before: draft });
  }

  const close = (which?: Open) => {
    const { open } = current.current;
    if (!open || (which && which !== open)) return;
    closeAndSave();
    opener.current?.focus();
  };

  const editorValue: Editor = {
    open: editor.open,
    draft: editor.draft,
    closeForDrag: closeAndSave,
    select(item, from) {
      // A new event isn't editable until the server has it: an edit would have no id to target.
      if (state.saves.some((s) => s.op === "create" && s.item.key === item.key)) return;
      openEditor(item, false, item.kind === "due" ? null : draftFrom(item, zone), from);
    },
    createAt(date, minute, from, endMinute) {
      const draft =
        endMinute === undefined
          ? newDraft(date, minute, zone)
          : rangeDraft(date, minute, endMinute, zone);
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
        firstOfSeries: false,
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
      if (!open.isNew && open.item.ref) {
        start({ op: "delete", input: { target: open.item.ref }, item: open.item });
      }
    },
    reschedule(item, timing, text) {
      closeAndSave();
      if (!item.ref) return;
      start({ op: "update", input: { target: item.ref, patch: { timing } }, item, text });
    },
    withPending,
    refreshed: (asOf) => dispatch({ type: "refreshed", asOf }),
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
          start({ op: "undo", input: done.undo, item: null, key: done.key });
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

/** Views call this so the layout-level provider knows the profile zone and areas. */
export function useEditorContext(zone: TimeZoneId, areas: readonly LifeArea[]): void {
  const setView = useContext(EditorContext)?.setView;
  useEffect(() => {
    setView?.((prev) => (prev.zone === zone && prev.areas === areas ? prev : { zone, areas }));
  }, [setView, zone, areas]);
}
