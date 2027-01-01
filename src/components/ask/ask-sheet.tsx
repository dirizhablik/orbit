"use client";

import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { ChevronLeft, ChevronRight, MessageSquare, X } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Dialog as DialogPrimitive } from "radix-ui";
import {
  askAction,
  askChatAction,
  askChipsAction,
  clearAskChatAction,
} from "@/app/(app)/ask-action";
import type { TimeFormat } from "@/components/calendar/format";
import { useEditor } from "@/components/editor/editor-provider";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import type { AskAnswer } from "@/modules/assistant/application";
import type { ChatTurn } from "@/modules/assistant/domain/chat";
import { CAP_NOTE, FREE_TIME_CHIP } from "@/modules/assistant/domain/copy";
import type { Mood } from "@/modules/assistant/domain";
import { planAt } from "@/modules/assistant/domain/answer";
import {
  canonicalInstant,
  localDateAt,
  LocalDateSchema,
  type Instant,
  type TimeZoneId,
} from "@/modules/shared/domain";
import { AnswerView, changesLeft, Chips } from "./answer-view";
import { dayDivider } from "./day-divider";
import { firstChangeDate, planHref } from "./plan-nav";
import { SavedAnswerView } from "./saved-answer";

type Picker = { slotStart: Instant | null; mood: Mood };
type Applied = Record<number, string>;
/**
 * One question and its answer; `at` is when it was asked, for the day dividers, and `now` is when
 * the answer came, for its day words ("Today").
 */
type Entry = {
  id: number;
  question: string;
  at: Instant;
  state:
    /** A turn loaded from the saved chat: text only. */
    | { kind: "saved"; turn: ChatTurn }
    | { kind: "asking" }
    | { kind: "failed" }
    /**
     * `applied`: its taps' result lines, kept so a redrawn answer never offers them again.
     * `turnId`: its saved turn, which a picker re-ask updates. `revision`: the editor's when its
     * question was sent; `frozen`: why it no longer applies (the calendar changed, or the sheet
     * closed).
     */
    | {
        kind: "answered";
        answer: AskAnswer;
        now: Instant;
        applied: Applied;
        /** The selected plan of an answer with versions. */
        plan: number;
        turnId: string | null;
        frozen: null | "changed" | "closed";
        revision: number;
      };
  /** Bumped by each ask, so only the newest answer for the entry lands. */
  version: number;
};

/** Scrolls the topmost `[data-preview]` to the middle once one exists (up to 3s); returns a cancel. */
function scrollToPreview(): () => void {
  const scroll = () => {
    const top = [...document.querySelectorAll("[data-preview]")].sort(
      (a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top,
    )[0];
    top?.scrollIntoView?.({ block: "center" });
    return !!top;
  };
  if (scroll()) return () => {};
  const observer = new MutationObserver(() => {
    if (scroll()) stop();
  });
  const timer = setTimeout(() => stop(), 3000);
  function stop() {
    observer.disconnect();
    clearTimeout(timer);
  }
  observer.observe(document.body, { childList: true, subtree: true });
  return stop;
}

const isPhone = () => window.matchMedia?.("(max-width: 760px)").matches ?? false;

/** The clock when an answer arrives (read in handlers, never while rendering). */
const clockNow = () => canonicalInstant(Date.now());

const AskContext = createContext<{ open(question?: string): void } | null>(null);

/** Opens the Ask Orbit sheet, asking `question` when given (the add bar's question). */
export function useAsk() {
  const ask = useContext(AskContext);
  if (!ask) throw new Error("useAsk needs an AskProvider above it");
  return ask;
}

/** The top bar's button. */
export function AskButton() {
  const { open } = useAsk();
  return (
    <button
      type="button"
      onClick={() => open()}
      aria-label="Ask Orbit"
      className="inline-flex items-center gap-[7px] rounded-md border bg-card px-3.5 py-[7px] text-sm font-medium outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
    >
      <MessageSquare aria-hidden="true" className="size-4" strokeWidth={1.6} />
      <span className="max-[1000px]:hidden max-[760px]:inline">Ask Orbit</span>
    </button>
  );
}

/** The bar's `‹ name ›`: the other plans are set aside once a card is applied. */
function PlanSwitcher({
  names,
  plan,
  locked,
  onPlan,
}: {
  names: string[];
  plan: number;
  locked: boolean;
  onPlan(n: number): void;
}) {
  const step = (by: number) => (e: MouseEvent) => {
    e.stopPropagation();
    onPlan((plan + by + names.length) % names.length);
  };
  const arrow =
    "grid size-8 place-items-center rounded-md outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";
  return (
    <span className="flex items-center gap-1">
      <button
        type="button"
        aria-label="Previous plan"
        disabled={locked}
        onClick={step(-1)}
        className={arrow}
      >
        <ChevronLeft aria-hidden="true" className="size-4" />
      </button>
      <span className="text-sm font-medium">{names[plan]}</span>
      <button
        type="button"
        aria-label="Next plan"
        disabled={locked}
        onClick={step(1)}
        className={arrow}
      >
        <ChevronRight aria-hidden="true" className="size-4" />
      </button>
    </span>
  );
}

/** The bar's count, a real button so the keyboard can expand the sheet too. */
const BarCount = ({ left }: { left: number }) => {
  const text = left === 0 ? "All applied" : `${left} ${left === 1 ? "change" : "changes"}`;
  return (
    <button
      type="button"
      aria-label={`Show answer: ${text}`}
      className="rounded-md px-1 py-1.5 text-sm text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {text}
    </button>
  );
};

/**
 * Ask Orbit: a side sheet (a bottom sheet on a phone) with the saved chat and this visit's
 * questions and answers, the suggestion chips and the input. It doesn't block the page, so a
 * toast's Undo stays in reach. Lives inside the editor, which applies the answers' taps.
 */
export function AskProvider({
  zone,
  timeFormat,
  children,
}: {
  zone: TimeZoneId;
  timeFormat: TimeFormat;
  children: ReactNode;
}) {
  const { revision, weekStart, calendarChanged } = useEditor();
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  // Where the page is, for the handlers that navigate (never read while rendering).
  const where = useRef({ pathname, search });
  useLayoutEffect(() => {
    where.current = { pathname, search };
  }, [pathname, search]);
  const [isOpen, setOpen] = useState(false);
  const [thread, setThread] = useState<Entry[]>([]);
  // What the handlers that land an answer must see: the thread, whether the sheet is open, and the
  // scroll to a plan's first preview that is still waiting for the page to draw it.
  const threadNow = useRef<Entry[]>([]);
  const openNow = useRef(false);
  const stopScroll = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    threadNow.current = thread;
    openNow.current = isOpen;
  });
  useEffect(() => () => stopScroll.current?.(), []);
  /** Whether the saved chat has turns before the oldest loaded. */
  const [more, setMore] = useState(false);
  const [confirming, setConfirming] = useState(false);
  /** On a phone, a live answer with cards folds the sheet into a bar so the day shows. */
  const [collapsed, setCollapsed] = useState(false);
  const controls = useRef<{ applyAll(): void } | null>(null);
  /** The clock for the day dividers, read when the sheet opens and at each ask. */
  const [now, setNow] = useState<Instant | null>(null);
  const [chips, setChips] = useState<string[] | null>(null);
  const [text, setText] = useState("");
  const ids = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const chipsAsked = useRef(false);
  const chatAsked = useRef(false);
  const earlierAsked = useRef(false);
  // The editor's revision, for the handlers that send a question (never read while rendering).
  const revisionNow = useRef(revision);
  useLayoutEffect(() => {
    revisionNow.current = revision;
  }, [revision]);
  const asking = thread.some((e) => e.state.kind === "asking");
  const lastId = thread.at(-1)?.id;

  // Braced: Chrome's scrollIntoView returns a promise, and React would call it as the cleanup.
  // On a new last entry only: earlier turns put first keep the place.
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: "end" });
  }, [lastId]);

  /**
   * An AI plan's first change is shown: the calendar goes to its day or week (when it isn't on
   * screen), then the topmost preview scrolls into view once the page has drawn it.
   */
  function showPlan(answer: AskAnswer, plan: number, applied: Applied, now: Instant) {
    if (answer.intent !== "ai") return;
    const date = firstChangeDate(planAt(answer, plan).actions, applied, zone);
    if (!date) return;
    const today = LocalDateSchema.parse(localDateAt(Date.parse(now), zone));
    const phone = isPhone();
    const href = planHref(
      where.current,
      date,
      today,
      weekStart === "SU" ? "sunday" : "monday",
      phone,
    );
    if (href) router.push(href);
    stopScroll.current?.();
    stopScroll.current = scrollToPreview();
  }

  function update(id: number, version: number, state: Entry["state"]) {
    setThread((all) =>
      all.map((e) => (e.id === id && e.version === version ? { ...e, state } : e)),
    );
  }

  /** `revision`: the editor's when the question was sent, as the server may have read it. */
  async function send(
    id: number,
    version: number,
    revision: number,
    question: string,
    picker?: Picker,
    turnId?: string,
  ) {
    const input = picker ? { question, picker, ...(turnId && { turnId }) } : { question };
    const result = await askAction(input).catch(() => ({ ok: false as const }));
    const now = clockNow();
    // Only a live answer takes the calendar along: unfrozen, its entry still this version, sheet open.
    const live =
      result.ok &&
      revision === revisionNow.current &&
      openNow.current &&
      threadNow.current.some((e) => e.id === id && e.version === version);
    if (result.ok && live) {
      showPlan(result.answer, 0, {}, now);
      // Folds only for a plan with something on the calendar to look at.
      const onCalendar = firstChangeDate(planAt(result.answer, 0).actions, {}, zone) !== null;
      if (result.answer.intent === "ai" && onCalendar && isPhone()) setCollapsed(true);
    }
    update(
      id,
      version,
      result.ok
        ? {
            kind: "answered",
            answer: result.answer,
            now,
            applied: {},
            plan: 0,
            turnId: result.turnId,
            // Landing after the sheet closed, it is as frozen as the answers closing froze.
            frozen: openNow.current ? null : "closed",
            revision,
          }
        : { kind: "failed" },
    );
  }

  /** One ask at a time, whichever way it comes (typed, a chip, the add bar): a second is ignored. */
  function ask(question: string, picker?: Picker) {
    if (asking) return;
    setCollapsed(false);
    const id = ++ids.current;
    const at = clockNow();
    setNow(at);
    setThread((all) => [...all, { id, question, at, state: { kind: "asking" }, version: 0 }]);
    void send(id, 0, revisionNow.current, question, picker);
  }

  const savedEntries = (turns: ChatTurn[]): Entry[] =>
    turns.map((turn) => ({
      id: ++ids.current,
      question: turn.question,
      at: turn.createdAt,
      state: { kind: "saved", turn },
      version: 0,
    }));

  /** The saved chat, once a page: it goes before anything asked while it loaded. */
  function loadChat() {
    if (chatAsked.current) return;
    chatAsked.current = true;
    void askChatAction({})
      .catch(() => ({ ok: false as const }))
      .then((r) => {
        if (!r.ok) {
          chatAsked.current = false; // the next open tries again
          return;
        }
        const loaded = savedEntries(r.turns);
        // A question answered while an earlier load failed is saved too: it shows once, live.
        setThread((all) => {
          const live = new Set(
            all.flatMap((e) => (e.state.kind === "answered" ? [e.state.turnId] : [])),
          );
          return [
            ...loaded.filter((e) => !(e.state.kind === "saved" && live.has(e.state.turn.id))),
            ...all,
          ];
        });
        setMore(r.more);
      });
  }

  function showEarlier() {
    const oldest = thread[0];
    if (earlierAsked.current || oldest?.state.kind !== "saved") return;
    earlierAsked.current = true;
    void askChatAction({ before: oldest.state.turn.createdAt })
      .catch(() => ({ ok: false as const }))
      .then((r) => {
        earlierAsked.current = false;
        if (!r.ok) return;
        const loaded = savedEntries(r.turns);
        setThread((all) => [...loaded, ...all]);
        setMore(r.more);
      });
  }

  /** A chip: the free-time one opens the rule-based picker, the others ask like a typed question. */
  function askChip(question: string) {
    ask(question, question === FREE_TIME_CHIP ? { slotStart: null, mood: "any" } : undefined);
  }

  /**
   * Deletes the saved chat, then empties the thread; a refused delete keeps it. A late answer for
   * a cleared entry finds no entry to land on: entry ids are never reused.
   */
  async function clearChat() {
    const result = await clearAskChatAction().catch(() => ({ ok: false }));
    setConfirming(false);
    if (!result.ok) return;
    setThread([]);
    setMore(false);
  }

  /**
   * Why an answer no longer applies. A change to the calendar the answer didn't make (the editor's
   * revision moved past the one it arrived at) freezes it: it was checked against the old calendar.
   */
  const frozenOf = (state: Extract<Entry["state"], { kind: "answered" }>) =>
    state.frozen ?? (state.revision === revision ? null : "changed");

  /** Closing keeps the thread, but no answer in it applies any more: asking checks again. */
  function setOpenAndFreeze(next: boolean) {
    setOpen(next);
    if (next) return;
    setCollapsed(false);
    setThread((all) =>
      all.map((e) =>
        e.state.kind === "answered" && !e.state.frozen
          ? { ...e, state: { ...e.state, frozen: frozenOf(e.state) ?? "closed" } }
          : e,
      ),
    );
  }

  /**
   * For the answer at `version` only: a tap's outcome mustn't land on a newer answer. Only the
   * newest answer's own taps and their Undo leave it live; any other answer's tap (or Undo)
   * changes the calendar under it.
   */
  function setApplied(id: number, version: number, next: (prev: Applied) => Applied) {
    const newest = threadNow.current.at(-1);
    if (newest?.id !== id || newest.version !== version) calendarChanged();
    setThread((all) =>
      all.map((e) =>
        e.id === id && e.version === version && e.state.kind === "answered"
          ? { ...e, state: { ...e.state, applied: next(e.state.applied) } }
          : e,
      ),
    );
  }

  /** Switching plans is refused while any card is applied; only the live answer moves the calendar. */
  function setPlan(id: number, version: number, plan: number) {
    const entry = thread.at(-1);
    if (
      entry?.id === id &&
      entry.version === version &&
      entry.state.kind === "answered" &&
      !frozenOf(entry.state) &&
      Object.keys(entry.state.applied).length === 0
    )
      showPlan(entry.state.answer, plan, {}, entry.state.now);
    setThread((all) =>
      all.map((e) =>
        e.id === id &&
        e.version === version &&
        e.state.kind === "answered" &&
        Object.keys(e.state.applied).length === 0
          ? { ...e, state: { ...e.state, plan } }
          : e,
      ),
    );
  }

  /** The picker's slot or mood: the same entry, answered again. */
  function reask(entry: Entry, picker: Picker) {
    if (asking) return;
    setCollapsed(false);
    const version = entry.version + 1;
    const turnId = entry.state.kind === "answered" ? entry.state.turnId : null;
    setThread((all) => all.map((e) => (e.id === entry.id ? { ...e, version } : e)));
    void send(entry.id, version, revisionNow.current, entry.question, picker, turnId ?? undefined);
  }

  function open(question?: string) {
    setOpen(true);
    setCollapsed(false); // the button unfolds the bar too
    setNow(clockNow());
    loadChat();
    if (!chipsAsked.current) {
      chipsAsked.current = true;
      void askChipsAction()
        .catch(() => ({ ok: false as const }))
        .then((r) => {
          if (r.ok) setChips(r.chips);
          else chipsAsked.current = false; // the next open tries again
        });
    }
    if (question) ask(question);
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const question = text.trim();
    if (!question || asking) return;
    setText("");
    ask(question);
  }

  // The bar speaks for the newest answer while it is live; a frozen one drops it.
  const last = thread.at(-1);
  const barred =
    collapsed && last?.state.kind === "answered" && !frozenOf(last.state) ? last : null;
  const barState = barred?.state.kind === "answered" ? barred.state : null;

  // After the bar opens the sheet, focus goes to the input, as on open.
  const focusAfterExpand = useRef(false);
  function expand() {
    focusAfterExpand.current = true;
    setCollapsed(false);
  }
  useEffect(() => {
    if (barred || !focusAfterExpand.current) return;
    focusAfterExpand.current = false;
    input.current?.focus();
  }, [barred]);

  // Folding hides the element that had focus: it goes to the bar's count, unless it is elsewhere.
  const barRef = useRef<HTMLDivElement>(null);
  const folded = !!barred;
  useEffect(() => {
    if (!folded) return;
    const active = document.activeElement;
    if (active && active !== document.body && !active.closest('[role="dialog"]')) return;
    barRef.current?.querySelector<HTMLElement>("button[aria-label^='Show answer']")?.focus();
  }, [folded]);

  const capShownBy = thread.find(
    (e) => e.state.kind === "answered" && e.state.answer.note === CAP_NOTE,
  )?.id;

  return (
    <AskContext.Provider value={{ open }}>
      {/* Marks the page while the sheet is open, so <main> can leave room for it. */}
      <div className="group/ask contents" data-ask={isOpen ? "open" : "closed"}>
        {children}
      </div>
      <DialogPrimitive.Root open={isOpen} onOpenChange={setOpenAndFreeze} modal={false}>
        <DialogPrimitive.Content
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            input.current?.focus();
          }}
          // The page stays usable beside it: only ✕ and Escape close it.
          onInteractOutside={(e) => e.preventDefault()}
          className="fixed inset-y-0 right-0 z-30 grid w-[min(440px,100%)] grid-rows-[auto_minmax(0,1fr)_auto] border-l bg-card shadow-[-16px_0_40px_rgba(26,29,36,.08)] outline-none max-[760px]:top-auto max-[760px]:max-h-[85dvh] max-[760px]:w-full max-[760px]:rounded-t-xl max-[760px]:border-t max-[760px]:border-l-0"
        >
          <div
            hidden={!!barred}
            className="flex h-14 items-center justify-between border-b pr-3 pl-5"
          >
            <DialogPrimitive.Title className="mr-auto font-semibold">
              Ask Orbit
            </DialogPrimitive.Title>
            {thread.length > 0 && (
              <button
                type="button"
                onClick={() => setConfirming(true)}
                className="rounded-md px-2.5 py-1.5 text-sm text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              >
                Clear chat
              </button>
            )}
            <DialogPrimitive.Close
              aria-label="Close"
              className="grid size-8 place-items-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X aria-hidden="true" className="size-4" />
            </DialogPrimitive.Close>
          </div>
          <div hidden={!!barred} className="flex flex-col gap-4 overflow-y-auto px-5 py-[18px]">
            {more && (
              <button
                type="button"
                onClick={showEarlier}
                className="self-center rounded-md px-2.5 py-1.5 text-sm text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              >
                Show earlier
              </button>
            )}
            {thread.map((entry, n) => {
              const day = now && dayDivider(entry.at, now, zone);
              const newDay = day && (n === 0 || day !== dayDivider(thread[n - 1]!.at, now, zone));
              return (
                <div key={entry.id} className="flex flex-col gap-4">
                  {newDay && (
                    <p className="m-0 text-center text-xs font-medium text-muted-foreground">
                      {day}
                    </p>
                  )}
                  <p className="m-0 max-w-[85%] self-end rounded-xl bg-background px-3 py-2">
                    {entry.question}
                  </p>
                  {entry.state.kind === "saved" ? (
                    <SavedAnswerView answer={entry.state.turn.answer} />
                  ) : entry.state.kind === "asking" ? (
                    <p role="status" className="m-0 animate-pulse text-muted-foreground">
                      Thinking…
                    </p>
                  ) : entry.state.kind === "failed" ? (
                    <p className="m-0 text-muted-foreground">Couldn&apos;t answer. Try again.</p>
                  ) : (
                    <div className="grid gap-3">
                      {entry.state.answer.note &&
                        (entry.state.answer.note !== CAP_NOTE || entry.id === capShownBy) && (
                          <p className="m-0 text-sm text-muted-foreground">
                            {entry.state.answer.note}
                          </p>
                        )}
                      <AnswerView
                        key={entry.version}
                        answer={entry.state.answer}
                        now={entry.state.now}
                        zone={zone}
                        timeFormat={timeFormat}
                        chips={chips ?? []}
                        onAsk={askChip}
                        onPick={(picker) => reask(entry, picker)}
                        onClose={() => setOpenAndFreeze(false)}
                        applied={entry.state.applied}
                        onApplied={(next) => setApplied(entry.id, entry.version, next)}
                        plan={entry.state.plan}
                        onPlan={(n) => setPlan(entry.id, entry.version, n)}
                        newest={entry === thread.at(-1)}
                        frozen={frozenOf(entry.state)}
                        controls={entry === barred ? controls : undefined}
                      />
                    </div>
                  )}
                </div>
              );
            })}
            <div ref={end} />
          </div>
          <div hidden={!!barred} className="grid gap-3 border-t px-5 pt-3 pb-5">
            {thread.length === 0 && chips && <Chips chips={chips} onAsk={askChip} />}
            <form
              onSubmit={onSubmit}
              autoComplete="off"
              className="flex gap-2 rounded-[10px] border py-[5px] pr-[5px] pl-3 focus-within:ring-2 focus-within:ring-ring"
            >
              <input
                ref={input}
                value={text}
                onChange={(e) => setText(e.target.value)}
                aria-label="Ask about your time"
                placeholder="Ask about your time"
                className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-faint"
              />
              <button
                type="submit"
                disabled={asking}
                className="rounded-md bg-primary px-3.5 py-[7px] text-sm font-medium text-primary-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-50"
              >
                Ask
              </button>
            </form>
          </div>
          {barred && barState && (
            <div
              ref={barRef}
              role="region"
              aria-label="Answer"
              onClick={expand}
              className="flex h-14 items-center gap-2 border-t bg-card px-4"
            >
              {barState.answer.plans.length >= 2 && (
                <PlanSwitcher
                  names={barState.answer.plans.map((p) => p.name)}
                  plan={barState.plan}
                  locked={Object.keys(barState.applied).length > 0}
                  onPlan={(n) => setPlan(barred.id, barred.version, n)}
                />
              )}
              <BarCount left={changesLeft(barState.answer, barState.plan, barState.applied)} />
              {changesLeft(barState.answer, barState.plan, barState.applied) > 0 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    controls.current?.applyAll();
                  }}
                  className="ml-auto rounded-md bg-primary px-3.5 py-[7px] text-sm font-medium text-primary-foreground outline-none hover:bg-primary/85 focus-visible:ring-2 focus-visible:ring-ring"
                >
                  Apply all
                </button>
              )}
            </div>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Root>
      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent
          aria-describedby={undefined}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            input.current?.focus();
          }}
        >
          <DialogTitle>Delete the whole chat? This can&apos;t be undone.</DialogTitle>
          <div className="mt-5 flex justify-end gap-2">
            <DialogClose>Cancel</DialogClose>
            <Button variant="destructive" onClick={() => void clearChat()}>
              Delete
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </AskContext.Provider>
  );
}
