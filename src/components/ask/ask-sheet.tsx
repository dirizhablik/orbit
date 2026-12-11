"use client";

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { MessageSquare, X } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { askAction, askChipsAction } from "@/app/(app)/ask-action";
import type { TimeFormat } from "@/components/calendar/format";
import type { AskAnswer } from "@/modules/assistant/application";
import type { Mood } from "@/modules/assistant/domain";
import { canonicalInstant, type Instant, type TimeZoneId } from "@/modules/shared/domain";
import { AnswerView, Chips } from "./answer-view";

type Picker = { slotStart: Instant | null; mood: Mood };
type Applied = Record<number, string>;
/** One question and its answer; `now` is when the answer came, for its day words ("Today"). */
type Entry = {
  id: number;
  question: string;
  state:
    | { kind: "asking" }
    | { kind: "failed" }
    /** `applied`: its taps' result lines, kept here so a reopened sheet never offers them again. */
    | { kind: "answered"; answer: AskAnswer; now: Instant; applied: Applied };
  /** Bumped by each ask, so only the newest answer for the entry lands. */
  version: number;
};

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

/**
 * Ask Orbit: a side sheet (a bottom sheet on a phone) with this visit's questions and answers,
 * the suggestion chips and the input. It doesn't block the page, so a toast's Undo stays in reach.
 * Lives inside the editor, which applies the answers' taps.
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
  const [isOpen, setOpen] = useState(false);
  const [thread, setThread] = useState<Entry[]>([]);
  const [chips, setChips] = useState<string[] | null>(null);
  const [text, setText] = useState("");
  const ids = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const chipsAsked = useRef(false);

  useEffect(() => end.current?.scrollIntoView?.({ block: "end" }), [thread.length]);

  function update(id: number, version: number, state: Entry["state"]) {
    setThread((all) =>
      all.map((e) => (e.id === id && e.version === version ? { ...e, state } : e)),
    );
  }

  async function send(id: number, version: number, question: string, picker?: Picker) {
    const result = await askAction(picker ? { question, picker } : { question }).catch(() => ({
      ok: false as const,
    }));
    update(
      id,
      version,
      result.ok
        ? { kind: "answered", answer: result.answer, now: clockNow(), applied: {} }
        : { kind: "failed" },
    );
  }

  function ask(question: string) {
    const id = ++ids.current;
    setThread((all) => [...all, { id, question, state: { kind: "asking" }, version: 0 }]);
    void send(id, 0, question);
  }

  /** For the answer at `version` only: a tap's outcome mustn't land on a newer answer. */
  function setApplied(id: number, version: number, next: (prev: Applied) => Applied) {
    setThread((all) =>
      all.map((e) =>
        e.id === id && e.version === version && e.state.kind === "answered"
          ? { ...e, state: { ...e.state, applied: next(e.state.applied) } }
          : e,
      ),
    );
  }

  /** The picker's slot or mood: the same entry, answered again. */
  function reask(entry: Entry, picker: Picker) {
    const version = entry.version + 1;
    setThread((all) => all.map((e) => (e.id === entry.id ? { ...e, version } : e)));
    void send(entry.id, version, entry.question, picker);
  }

  function open(question?: string) {
    setOpen(true);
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
    if (!question) return;
    setText("");
    ask(question);
  }

  return (
    <AskContext.Provider value={{ open }}>
      {children}
      <DialogPrimitive.Root open={isOpen} onOpenChange={setOpen} modal={false}>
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
          <div className="flex h-14 items-center justify-between border-b pr-3 pl-5">
            <DialogPrimitive.Title className="font-semibold">Ask Orbit</DialogPrimitive.Title>
            <DialogPrimitive.Close
              aria-label="Close"
              className="grid size-8 place-items-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X aria-hidden="true" className="size-4" />
            </DialogPrimitive.Close>
          </div>
          <div className="flex flex-col gap-4 overflow-y-auto px-5 py-[18px]">
            {thread.map((entry) => (
              <div key={entry.id} className="flex flex-col gap-4">
                <p className="m-0 max-w-[85%] self-end rounded-xl bg-background px-3 py-2">
                  {entry.question}
                </p>
                {entry.state.kind === "asking" ? (
                  <div role="status" aria-label="Answering" className="flex gap-1 py-2">
                    {[0, 1, 2].map((i) => (
                      <span
                        key={i}
                        className="size-1.5 animate-pulse rounded-full bg-muted-foreground"
                      />
                    ))}
                  </div>
                ) : entry.state.kind === "failed" ? (
                  <p className="m-0 text-muted-foreground">Couldn&apos;t answer. Try again.</p>
                ) : (
                  <AnswerView
                    key={entry.version}
                    answer={entry.state.answer}
                    now={entry.state.now}
                    zone={zone}
                    timeFormat={timeFormat}
                    chips={chips ?? []}
                    onAsk={ask}
                    onPick={(picker) => reask(entry, picker)}
                    onClose={() => setOpen(false)}
                    applied={entry.state.applied}
                    onApplied={(next) => setApplied(entry.id, entry.version, next)}
                    preview={entry === thread.at(-1)}
                  />
                )}
              </div>
            ))}
            <div ref={end} />
          </div>
          <div className="grid gap-3 border-t px-5 pt-3 pb-5">
            {thread.length === 0 && chips && <Chips chips={chips} onAsk={ask} />}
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
                className="rounded-md bg-primary px-3.5 py-[7px] text-sm font-medium text-primary-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              >
                Ask
              </button>
            </form>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Root>
    </AskContext.Provider>
  );
}
