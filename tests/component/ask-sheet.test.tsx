process.env.TZ = "Asia/Tokyo"; // the laptop's zone differs from the profile's
import { useEffect } from "react";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { AskAnswer } from "@/modules/assistant/application";
import type { ChatTurn, SavedAnswer } from "@/modules/assistant/domain/chat";
import { wallTimeToInstant, type CalendarItem } from "@/modules/events/domain";
import type { EventId, LifeAreaId, LocalDate, TaskId, TimeZoneId } from "@/modules/shared/domain";

const server = vi.hoisted(() => ({
  askAction: vi.fn(),
  askChipsAction: vi.fn(),
  askChatAction: vi.fn(),
  clearAskChatAction: vi.fn(),
}));
vi.mock("@/app/(app)/ask-action", () => server);
const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => router,
}));

import { AskButton, AskProvider } from "@/components/ask/ask-sheet";
import { AddGhost, layoutWithGhosts, useGhosts } from "@/components/calendar/drag-ghost";
import {
  EditorProvider,
  useEditor,
  type EditorActions,
  type Previews,
} from "@/components/editor/editor-provider";
import { AddBar } from "@/components/layout/add-bar";

const NY = "America/New_York" as TimeZoneId;
const at = (date: string, minute: number) => wallTimeToInstant(date as LocalDate, minute, NY);
// Wednesday 2026-12-09, 2pm in New York.
const NOW = at("2026-12-09", 14 * 60);
const GYM = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as LifeAreaId;
const TASK_A = "dddddddd-dddd-4ddd-8ddd-000000000001" as TaskId;
const TASK_B = "dddddddd-dddd-4ddd-8ddd-000000000002" as TaskId;
const PARTY = "ffffffff-ffff-4fff-8fff-000000000001" as EventId;

const CHIPS = [
  "What should I do with my free time?",
  "Plan my day",
  "How is my week going?",
  "Could I start something new?",
];
const answer = (over: Partial<AskAnswer>): AskAnswer => ({
  intent: null,
  lines: [],
  actions: [],
  misfits: [],
  plans: [],
  picker: null,
  note: null,
  asks: false,
  ...over,
});
const SLOT_A = { start: at("2026-12-09", 14 * 60), end: at("2026-12-09", 16 * 60) };
const SLOT_B = { start: at("2026-12-10", 18 * 60), end: at("2026-12-10", 21 * 60) };
const freeTime = (mood: "any" | "low", slot = SLOT_A) =>
  answer({
    intent: "free_time",
    lines: [`Today, 2pm to 4pm is free.`],
    actions: [
      {
        label: "Add",
        detail: "9 days since",
        kind: "add_event",
        event: { title: "Gym", start: slot.start, end: slot.end, lifeAreaId: GYM },
      },
    ],
    misfits: [{ title: "Long read", why: "Needs 3h, you have 2h" }],
    picker: { slot, mood, slots: [SLOT_A, SLOT_B] },
  });
const planDay = answer({
  intent: "plan_day",
  lines: ["Today, 2 tasks fit between 2pm and 4pm."],
  actions: [
    {
      label: "Add all",
      kind: "schedule_tasks",
      tasks: [
        {
          taskId: TASK_A,
          title: "Essay",
          start: SLOT_A.start,
          end: at("2026-12-09", 15 * 60),
          lifeAreaId: null,
        },
        {
          taskId: TASK_B,
          title: "Read",
          start: at("2026-12-09", 15 * 60),
          end: SLOT_A.end,
          lifeAreaId: null,
        },
      ],
    },
    {
      label: "Add",
      detail: "2pm to 3pm",
      kind: "schedule_task",
      taskId: TASK_A,
      title: "Essay",
      start: SLOT_A.start,
      end: at("2026-12-09", 15 * 60),
      lifeAreaId: null,
    },
    {
      label: "Add",
      detail: "3pm to 4pm",
      kind: "schedule_task",
      taskId: TASK_B,
      title: "Read",
      start: at("2026-12-09", 15 * 60),
      end: SLOT_A.end,
      lifeAreaId: null,
    },
  ],
  misfits: [{ title: "Thesis", why: "Needs 1h, no free stretch that long is left" }],
});
const shouldI = answer({
  intent: "should_i",
  lines: ["You can, if you go late and leave early.", "Next: Presentation, Sun 9am."],
  actions: [
    {
      label: "Go from 9pm to 12:45am",
      kind: "edit_event",
      target: { kind: "event", id: PARTY },
      itemKey: `event:${PARTY}`,
      start: at("2026-12-12", 21 * 60),
      end: at("2026-12-13", 45),
      title: "Jordan's party",
      lifeAreaId: GYM,
      was: { start: at("2026-12-12", 21 * 60), end: at("2026-12-13", 2 * 60) },
    },
    {
      label: "Skip it",
      kind: "cancel_event",
      target: { kind: "event", id: PARTY },
      itemKey: `event:${PARTY}`,
      was: { start: at("2026-12-12", 21 * 60), end: at("2026-12-13", 2 * 60) },
      followUp: { title: "Follow up: Jordan's party", lifeAreaId: GYM },
    },
  ],
});
/** An AI answer: Study fits only once the party moves out, so its tap moves the party too. */
const STUDY = { start: at("2026-12-09", 18 * 60), end: at("2026-12-09", 19 * 60) };
const MOVED = { start: at("2026-12-09", 20 * 60), end: at("2026-12-09", 21 * 60) };
const aiAnswer = answer({
  intent: "ai",
  lines: ["Move the party later, then study.", "Say <b>hi</b> to Sam."],
  actions: [
    {
      label: "Add Study, Today 6pm–7pm",
      kind: "add_event",
      event: { title: "Study", ...STUDY, lifeAreaId: null },
      needs: [1],
    },
    {
      label: "Move Jordan's party to Today 8pm–9pm",
      kind: "edit_event",
      target: { kind: "event", id: PARTY },
      itemKey: `event:${PARTY}`,
      ...MOVED,
      title: "Jordan's party",
      lifeAreaId: null,
      was: { start: at("2026-12-09", 19 * 60), end: at("2026-12-09", 22 * 60) },
    },
    { label: "Add task Call Sam", kind: "add_task", title: "Call Sam", lifeAreaId: null },
  ],
  misfits: [{ title: "Add Nap, Today 3pm–4pm", why: "overlaps Meeting" }],
});
const MOVE_STEP = {
  op: "update",
  input: {
    target: { kind: "event", id: PARTY },
    patch: { timing: { kind: "timed", ...MOVED } },
  },
};
const STUDY_STEP = {
  op: "create",
  input: {
    title: "Study",
    timing: { kind: "timed", ...STUDY },
    lifeAreaId: null,
    location: null,
    meetingLink: null,
    notes: null,
    busy: true,
  },
};
/** A saved turn: what the sheet showed, as text only. */
const saved = (id: string, question: string, createdAt: string, over: Partial<SavedAnswer> = {}) =>
  ({
    id,
    question,
    createdAt,
    answer: {
      ai: true,
      lines: [`Answer to ${question}`],
      note: null,
      asks: false,
      plans: [
        {
          name: null,
          cards: [{ label: `Card of ${question}`, detail: "Also: something" }],
          misfits: [{ title: "Nap", why: "overlaps Meeting" }],
        },
      ],
      ...over,
    },
  }) as ChatTurn;
const TURN = "cccccccc-cccc-4ccc-8ccc-000000000001";
const MONDAY_TURN = saved("t1", "Plan Monday?", at("2026-12-07", 10 * 60));
const TODAY_TURN = saved("t2", "Plan today?", at("2026-12-09", 9 * 60));
const card = (name: RegExp) => within(sheet()).getByRole("listitem", { name });
const findCard = (name: RegExp) => within(sheet()).findByRole("listitem", { name });
const UNDO = { kind: "batch", steps: [{ event: { kind: "delete", eventId: PARTY } }] };
/** The party as the calendar shows it, for an edit made on the calendar after a tap. */
const PARTY_ITEM = {
  key: `event:${PARTY}`,
  kind: "event",
  title: "Jordan's party",
  timing: { kind: "timed", start: at("2026-12-12", 20 * 60), end: at("2026-12-13", 60) },
  lifeAreaId: null,
  origin: null,
  sourceColor: null,
  location: null,
  notes: null,
  meetingLink: null,
  busy: true,
  ref: { kind: "event", id: PARTY },
  repeat: null,
  rule: null,
  firstOfSeries: false,
  alsoLifeAreaIds: [],
  areaGuess: null,
  overdue: false,
  task: null,
} as CalendarItem;

/** What the calendar would draw on Wed Dec 9, and the editor's previews as they stand. */
const seen: { previews: Previews } = { previews: { adds: [], leaving: [] } };
function TodayGhosts() {
  const { previews } = useEditor();
  useEffect(() => {
    seen.previews = previews;
  }, [previews]);
  const { ghosts } = layoutWithGhosts(
    { date: "2026-12-09" as LocalDate, allDay: [], timed: [], due: [] },
    NY,
    useGhosts(),
  );
  return (
    <AddGhost
      ghosts={ghosts}
      timelineStart={0}
      pxPerMinute={1}
      timeFormat="12h"
      areaColors={new Map()}
    />
  );
}

/** A calendar drag of the party, made outside the sheet. */
function MoveParty() {
  const editor = useEditor();
  const timing = {
    kind: "timed" as const,
    start: at("2026-12-12", 22 * 60),
    end: at("2026-12-13", 120),
  };
  return (
    <button type="button" onClick={() => editor.reschedule(PARTY_ITEM, timing, () => "Moved")}>
      Move party
    </button>
  );
}

function setup() {
  const actions = {
    batch: vi.fn(async () => ({ ok: true as const, savedAt: 0, undo: UNDO })),
    undoBatch: vi.fn(async () => ({ ok: true as const, savedAt: 0 })),
    update: vi.fn(() => new Promise(() => {})), // a calendar edit, still in flight
    undo: vi.fn(async () => ({ ok: true as const, savedAt: 0 })),
    previewAdd: vi.fn(async () => ({ ok: true as const, savedAt: 0, kind: "inbox" as const })),
  } as unknown as EditorActions &
    Record<"batch" | "undoBatch" | "update" | "undo" | "previewAdd", ReturnType<typeof vi.fn>>;
  const view = render(
    <EditorProvider actions={actions}>
      <AskProvider zone={NY} timeFormat="12h">
        <AskButton />
        <AddBar zone={NY} areas={[]} timeFormat="12h" />
        <MoveParty />
        <div data-testid="today">
          <TodayGhosts />
        </div>
      </AskProvider>
    </EditorProvider>,
  );
  return { actions, container: view.container };
}
const ghosts = () =>
  [...screen.getByTestId("today").querySelectorAll("[data-add-ghost]")].map((g) => g.textContent);

const sheet = () => screen.getByRole("dialog", { name: "Ask Orbit" });
const input = () => within(sheet()).getByPlaceholderText("Ask about your time");
async function openAndAsk(question: string) {
  await userEvent.click(screen.getByRole("button", { name: "Ask Orbit" }));
  await userEvent.type(input(), question);
  await userEvent.click(within(sheet()).getByRole("button", { name: "Ask" }));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
  server.askAction.mockReset();
  server.askChipsAction.mockReset().mockResolvedValue({ ok: true, chips: CHIPS });
  server.askChatAction.mockReset().mockResolvedValue({ ok: true, turns: [], more: false });
  server.clearAskChatAction.mockReset().mockResolvedValue({ ok: true });
  router.push.mockReset();
});

describe("Ask Orbit sheet", () => {
  it("opens from the top bar with the chips; a party chip only when the server offers one", async () => {
    setup();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Ask Orbit" }));
    for (const chip of CHIPS) {
      expect(await within(sheet()).findByRole("button", { name: chip })).toBeInTheDocument();
    }
    expect(within(sheet()).queryByRole("button", { name: /^Can I go to/ })).toBeNull();
    expect(input()).toHaveFocus();
  });

  it("shows the party chip the server found, and asking a chip asks its question", async () => {
    server.askChipsAction.mockResolvedValue({
      ok: true,
      chips: [...CHIPS.slice(0, 3), "Can I go to Jordan's party?", CHIPS[3]],
    });
    server.askAction.mockResolvedValue({ ok: true, answer: shouldI });
    setup();
    await userEvent.click(screen.getByRole("button", { name: "Ask Orbit" }));
    await userEvent.click(
      await within(sheet()).findByRole("button", { name: "Can I go to Jordan's party?" }),
    );
    expect(server.askAction).toHaveBeenCalledWith({ question: "Can I go to Jordan's party?" });
    expect(
      await within(sheet()).findByText("You can, if you go late and leave early."),
    ).toBeVisible();
  });

  it("asking shows the question, then the answer's lines and actions", async () => {
    server.askAction.mockResolvedValue({ ok: true, answer: shouldI });
    setup();
    await openAndAsk("Can I go to the party Saturday?");
    expect(within(sheet()).getByText("Can I go to the party Saturday?")).toBeVisible();
    expect(await within(sheet()).findByText("Next: Presentation, Sun 9am.")).toBeVisible();
    expect(within(sheet()).getByRole("button", { name: "Go from 9pm to 12:45am" })).toBeVisible();
    expect(within(sheet()).getByRole("button", { name: "Skip it" })).toBeVisible();
    expect(input()).toHaveValue("");
  });

  it("an action applies through the editor, is replaced by its result line, and Undo is in the toast", async () => {
    server.askAction.mockResolvedValue({ ok: true, answer: shouldI });
    const { actions } = setup();
    await openAndAsk("Can I go to the party Saturday?");
    await userEvent.click(await within(sheet()).findByRole("button", { name: "Skip it" }));
    // Delete the event and add the follow-up task: one tap, one batch, one Undo.
    expect(actions.batch).toHaveBeenCalledWith({
      steps: [
        { op: "delete", input: { target: { kind: "event", id: PARTY } } },
        { op: "addTask", input: { text: "Follow up: Jordan's party", lifeAreaId: GYM } },
      ],
    });
    const result = `Skipped. Added "Follow up: Jordan's party" to your Inbox.`;
    expect(within(sheet()).getByText(result)).toBeVisible();
    expect(within(sheet()).queryByRole("button", { name: "Skip it" })).toBeNull();
    expect(within(sheet()).queryByRole("button", { name: /^Go from/ })).toBeNull();
    const toast = await screen.findByRole("button", { name: "Undo" });
    await userEvent.click(toast);
    await waitFor(() => expect(actions.undoBatch).toHaveBeenCalledWith(UNDO));
  });

  it("a skip without a follow-up only deletes the event", async () => {
    const skip = { ...shouldI.actions[1]!, followUp: null } as AskAnswer["actions"][number];
    server.askAction.mockResolvedValue({ ok: true, answer: { ...shouldI, actions: [skip] } });
    const { actions } = setup();
    await openAndAsk("Skip the party?");
    await userEvent.click(await within(sheet()).findByRole("button", { name: "Skip it" }));
    expect(actions.batch).toHaveBeenCalledWith({
      steps: [{ op: "delete", input: { target: { kind: "event", id: PARTY } } }],
    });
    expect(within(sheet()).getByText("Skipped.")).toBeVisible();
  });

  it("a later edit of the event takes the tap's Undo away: it never undoes over the edit", async () => {
    server.askAction.mockResolvedValue({ ok: true, answer: shouldI });
    const { actions } = setup();
    await openAndAsk("Can I go to the party Saturday?");
    await userEvent.click(await within(sheet()).findByRole("button", { name: "Skip it" }));
    expect(await screen.findByRole("button", { name: "Undo" })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Move party" }));
    expect(actions.update).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    expect(actions.undoBatch).not.toHaveBeenCalled();
  });

  it("an edit made while the tap is saving waits for it, and the tap brings no Undo", async () => {
    server.askAction.mockResolvedValue({ ok: true, answer: shouldI });
    const { actions } = setup();
    let finish!: (result: unknown) => void;
    actions.batch.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    await openAndAsk("Can I go to the party Saturday?");
    await userEvent.click(await within(sheet()).findByRole("button", { name: /^Go from/ }));
    await userEvent.click(screen.getByRole("button", { name: "Move party" }));
    // The edit is queued behind the tap's write of the same event.
    expect(actions.update).not.toHaveBeenCalled();
    await act(async () => finish({ ok: true, savedAt: 0, undo: UNDO }));
    await waitFor(() => expect(actions.update).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("a tap takes away an older edit's Undo of the same event, so it can't undo over the tap", async () => {
    server.askAction.mockResolvedValue({ ok: true, answer: shouldI });
    const { actions } = setup();
    const moved = { kind: "patch", eventId: PARTY, fields: { timing: PARTY_ITEM.timing } };
    actions.update.mockResolvedValueOnce({ ok: true, savedAt: 0, undo: moved });
    let finish!: (result: unknown) => void;
    actions.batch.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Move party" }));
    expect(await screen.findByRole("button", { name: "Undo" })).toBeVisible();
    await openAndAsk("Can I go to the party Saturday?");
    await userEvent.click(await within(sheet()).findByRole("button", { name: /^Go from/ }));
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    await act(async () => finish({ ok: true, savedAt: 0, undo: UNDO }));
    // The Undo now is the tap's own.
    await userEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(actions.undoBatch).toHaveBeenCalledWith(UNDO));
    expect(actions.undo).not.toHaveBeenCalled();
  });

  it("a failed tap gives its buttons back, with no Retry that could send it twice", async () => {
    server.askAction.mockResolvedValue({ ok: true, answer: shouldI });
    const { actions } = setup();
    actions.batch.mockResolvedValueOnce({ ok: false });
    await openAndAsk("Can I go to the party Saturday?");
    await userEvent.click(await within(sheet()).findByRole("button", { name: "Skip it" }));
    expect(await within(sheet()).findByRole("button", { name: "Skip it" })).toBeVisible();
    expect(within(sheet()).queryByText(/^Skipped\./)).toBeNull();
    expect(await screen.findByText("Couldn't save")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("a tap that partly saved says so and isn't offered again", async () => {
    server.askAction.mockResolvedValue({ ok: true, answer: shouldI });
    const { actions } = setup();
    actions.batch.mockResolvedValueOnce({ ok: false, partial: true });
    await openAndAsk("Can I go to the party Saturday?");
    await userEvent.click(await within(sheet()).findByRole("button", { name: "Skip it" }));
    const line = "Couldn't save all of it. Check your calendar.";
    expect(await within(sheet()).findByText(line)).toBeVisible();
    expect(within(sheet()).queryByRole("button", { name: "Skip it" })).toBeNull();
    expect(within(sheet()).queryByRole("button", { name: /^Go from/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("Go from edits the event's time, an occurrence with scope this", async () => {
    const occurrence = {
      kind: "occurrence",
      seriesId: PARTY,
      originalStart: at("2026-12-12", 21 * 60),
    };
    const edit = { ...shouldI.actions[0]!, target: occurrence } as AskAnswer["actions"][number];
    server.askAction.mockResolvedValue({ ok: true, answer: { ...shouldI, actions: [edit] } });
    const { actions } = setup();
    await openAndAsk("Can I go to the party Saturday?");
    await userEvent.click(await within(sheet()).findByRole("button", { name: /^Go from/ }));
    expect(actions.batch).toHaveBeenCalledWith({
      steps: [
        {
          op: "update",
          input: {
            target: occurrence,
            patch: {
              timing: {
                kind: "timed",
                start: at("2026-12-12", 21 * 60),
                end: at("2026-12-13", 45),
              },
            },
            scope: "this",
          },
        },
      ],
    });
    expect(within(sheet()).getByText("Now from 9pm to 12:45am")).toBeVisible();
  });

  it("plan my day: Add all books every task under one Undo, with Doesn't fit today", async () => {
    server.askAction.mockResolvedValue({ ok: true, answer: planDay });
    const { actions } = setup();
    await openAndAsk("Plan my day");
    expect(
      await within(sheet()).findByRole("heading", { name: "Doesn't fit today" }),
    ).toBeVisible();
    expect(within(sheet()).getByText("Thesis")).toBeVisible();
    // Add one alone first: Add all then books only the other.
    const essay = within(sheet()).getByRole("listitem", { name: "Essay" });
    await userEvent.click(within(essay).getByRole("button", { name: "Add" }));
    expect(actions.batch).toHaveBeenLastCalledWith({
      steps: [{ op: "schedule", input: { taskId: TASK_A, start: SLOT_A.start } }],
    });
    expect(within(essay).getByText("Scheduled: Essay, Today 2pm")).toBeVisible();
    await userEvent.click(within(sheet()).getByRole("button", { name: "Add all" }));
    expect(actions.batch).toHaveBeenLastCalledWith({
      steps: [{ op: "schedule", input: { taskId: TASK_B, start: at("2026-12-09", 15 * 60) } }],
    });
    expect(within(sheet()).queryByRole("button", { name: "Add" })).toBeNull();
    expect(within(sheet()).getByText("Scheduled 1 task")).toBeVisible();
  });

  it("plan my day previews its blocks on the calendar until they're added or the sheet closes", async () => {
    server.askAction.mockResolvedValue({ ok: true, answer: planDay });
    setup();
    await openAndAsk("Plan my day");
    await waitFor(() => expect(ghosts()).toEqual(["Essay2pm to 3pm", "Read3pm to 4pm"]));
    const essay = within(sheet()).getByRole("listitem", { name: "Essay" });
    await userEvent.click(within(essay).getByRole("button", { name: "Add" }));
    expect(ghosts()).toEqual(["Read3pm to 4pm"]);
    await userEvent.keyboard("{Escape}");
    expect(ghosts()).toEqual([]);
  });

  it("previews only the newest answer", async () => {
    server.askAction.mockResolvedValueOnce({ ok: true, answer: planDay });
    setup();
    await openAndAsk("Plan my day");
    await waitFor(() => expect(ghosts()).toHaveLength(2));
    server.askAction.mockResolvedValueOnce({ ok: true, answer: freeTime("any") });
    await userEvent.type(input(), "free time?{Enter}");
    await within(sheet()).findByRole("group", { name: "Time" });
    expect(ghosts()).toEqual([]);
    await userEvent.click(within(sheet()).getByRole("button", { name: "Close" }));
    expect(ghosts()).toEqual([]);
  });

  it("a free-time answer puts no ghosts on the calendar", async () => {
    server.askAction.mockResolvedValue({ ok: true, answer: freeTime("any") });
    setup();
    await openAndAsk("What should I do with my free time?");
    await within(sheet()).findByRole("group", { name: "Time" });
    await act(async () => {});
    expect(ghosts()).toEqual([]);
  });

  it("taking one choice of a should-I answer takes the other's ghost away", async () => {
    const goLate = {
      ...shouldI.actions[0]!,
      label: "Go from 8pm to 9pm",
      start: at("2026-12-09", 20 * 60),
      end: at("2026-12-09", 21 * 60),
    } as AskAnswer["actions"][number];
    server.askAction.mockResolvedValue({
      ok: true,
      answer: { ...shouldI, actions: [goLate, shouldI.actions[1]!] },
    });
    setup();
    await openAndAsk("Can I go to the party tonight?");
    await waitFor(() => expect(ghosts()).toEqual(["Jordan's party8pm to 9pmmoved from Sat 9pm"]));
    await userEvent.click(within(sheet()).getByRole("button", { name: "Skip it" }));
    expect(ghosts()).toEqual([]);
  });

  it("free time: the picker's slot and mood ask again; an idea's Add creates the event", async () => {
    server.askAction.mockResolvedValue({ ok: true, answer: freeTime("any"), turnId: TURN });
    const { actions } = setup();
    await openAndAsk("What should I do with my free time?");
    const time = await within(sheet()).findByRole("group", { name: "Time" });
    expect(within(time).getByRole("button", { name: "Today 2pm–4pm" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(within(sheet()).getByRole("heading", { name: "Doesn't fit" })).toBeVisible();

    server.askAction.mockResolvedValueOnce({ ok: true, answer: freeTime("low"), turnId: TURN });
    const feel = within(sheet()).getByRole("group", { name: "How you feel" });
    expect(
      within(feel)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Anything", "Focused", "Low energy", "Social"]);
    await userEvent.click(within(feel).getByRole("button", { name: "Low energy" }));
    // The re-ask updates the entry's saved turn instead of adding one.
    expect(server.askAction).toHaveBeenLastCalledWith({
      question: "What should I do with my free time?",
      picker: { slotStart: SLOT_A.start, mood: "low" },
      turnId: TURN,
    });
    // The answer is drawn again for the new mood.
    await waitFor(() =>
      expect(
        within(within(sheet()).getByRole("group", { name: "How you feel" })).getByRole("button", {
          name: "Low energy",
        }),
      ).toHaveAttribute("aria-pressed", "true"),
    );

    server.askAction.mockResolvedValueOnce({ ok: true, answer: freeTime("low", SLOT_B) });
    await userEvent.click(within(sheet()).getByRole("button", { name: "Tomorrow 6pm–9pm" }));
    expect(server.askAction).toHaveBeenLastCalledWith({
      question: "What should I do with my free time?",
      picker: { slotStart: SLOT_B.start, mood: "low" },
      turnId: TURN,
    });
    const gym = await within(sheet()).findByRole("listitem", { name: "Gym" });
    await waitFor(() => expect(within(gym).getByText("9 days since")).toBeVisible());
    await userEvent.click(within(gym).getByRole("button", { name: "Add" }));
    expect(actions.batch).toHaveBeenLastCalledWith({
      steps: [
        {
          op: "create",
          input: {
            title: "Gym",
            timing: { kind: "timed", start: SLOT_B.start, end: SLOT_B.end },
            lifeAreaId: GYM,
            location: null,
            meetingLink: null,
            notes: null,
            busy: true,
          },
        },
      ],
    });
    expect(within(gym).getByText("Added Gym, Tomorrow 6pm")).toBeVisible();
  });

  it("Open Me goes to Me and closes the sheet", async () => {
    server.askAction.mockResolvedValue({
      ok: true,
      answer: answer({
        intent: "week_recap",
        lines: ["12h so far this week."],
        actions: [{ label: "Open Me", kind: "open", href: "/me" }],
      }),
    });
    setup();
    await openAndAsk("How is my week going?");
    await userEvent.click(await within(sheet()).findByRole("button", { name: "Open Me" }));
    expect(router.push).toHaveBeenCalledWith("/me");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("the unknown answer offers the chips; a failed ask says so", async () => {
    server.askAction.mockResolvedValueOnce({
      ok: true,
      answer: answer({ lines: ["I can't answer that yet. Try one of these:"] }),
    });
    setup();
    await openAndAsk("Am I overdoing it?");
    const reply = await within(sheet()).findByText("I can't answer that yet. Try one of these:");
    const answerBox = reply.parentElement!;
    for (const chip of CHIPS)
      expect(within(answerBox).getByRole("button", { name: chip })).toBeVisible();

    server.askAction.mockResolvedValueOnce({ ok: false });
    await userEvent.type(input(), "again?{Enter}");
    expect(await within(sheet()).findByText("Couldn't answer. Try again.")).toBeVisible();
  });

  it("the add bar's question opens the sheet and asks it, instead of adding it", async () => {
    server.askAction.mockResolvedValue({ ok: true, answer: freeTime("any") });
    const { actions } = setup();
    const bar = screen.getByLabelText("Add something or ask Orbit");
    await userEvent.type(bar, "what should I do tonight?{Enter}");
    expect(server.askAction).toHaveBeenCalledWith({ question: "what should I do tonight?" });
    expect(within(sheet()).getByText("what should I do tonight?")).toBeVisible();
    expect(bar).toHaveValue("");
    expect(actions.previewAdd).not.toHaveBeenCalled();
  });

  it("opening loads the saved chat once: oldest first, by day, as text with no Apply", async () => {
    server.askChatAction.mockResolvedValue({
      ok: true,
      turns: [MONDAY_TURN, TODAY_TURN],
      more: false,
    });
    setup();
    await userEvent.click(screen.getByRole("button", { name: "Ask Orbit" }));
    expect(await within(sheet()).findByText("Answer to Plan today?")).toBeVisible();
    expect(server.askChatAction).toHaveBeenCalledWith({});
    const order = within(sheet())
      .getAllByText(/^(Plan Monday\?|Plan today\?|Mon Dec 7|Today)$/)
      .map((el) => el.textContent);
    expect(order).toEqual(["Mon Dec 7", "Plan Monday?", "Today", "Plan today?"]);
    expect(within(sheet()).getByText("Card of Plan Monday?")).toBeVisible();
    expect(within(sheet()).getAllByText("Ask again to use this plan.")).toHaveLength(2);
    expect(within(sheet()).queryByRole("button", { name: /Apply/ })).toBeNull();
    expect(within(sheet()).queryByRole("button", { name: "Show earlier" })).toBeNull();
    // A saved answer puts no ghosts on the calendar.
    expect(seen.previews.adds).toEqual([]);
    await userEvent.keyboard("{Escape}");
    await userEvent.click(screen.getByRole("button", { name: "Ask Orbit" }));
    expect(within(sheet()).getByText("Answer to Plan today?")).toBeVisible();
    expect(server.askChatAction).toHaveBeenCalledTimes(1);
  });

  it("a chat that didn't load loads on the next open", async () => {
    server.askChatAction.mockResolvedValueOnce({ ok: false });
    server.askChatAction.mockResolvedValueOnce({ ok: true, turns: [TODAY_TURN], more: false });
    setup();
    await userEvent.click(screen.getByRole("button", { name: "Ask Orbit" }));
    await act(async () => {});
    await userEvent.keyboard("{Escape}");
    await userEvent.click(screen.getByRole("button", { name: "Ask Orbit" }));
    expect(await within(sheet()).findByText("Answer to Plan today?")).toBeVisible();
    expect(server.askChatAction).toHaveBeenCalledTimes(2);
  });

  it("Show earlier loads the turns before the oldest and puts them first", async () => {
    server.askChatAction.mockResolvedValueOnce({ ok: true, turns: [TODAY_TURN], more: true });
    server.askChatAction.mockResolvedValueOnce({ ok: true, turns: [MONDAY_TURN], more: false });
    setup();
    await userEvent.click(screen.getByRole("button", { name: "Ask Orbit" }));
    await userEvent.click(await within(sheet()).findByRole("button", { name: "Show earlier" }));
    expect(server.askChatAction).toHaveBeenLastCalledWith({ before: TODAY_TURN.createdAt });
    await within(sheet()).findByText("Plan Monday?");
    const order = within(sheet())
      .getAllByText(/^(Plan Monday\?|Plan today\?)$/)
      .map((el) => el.textContent);
    expect(order).toEqual(["Plan Monday?", "Plan today?"]);
    expect(within(sheet()).queryByRole("button", { name: "Show earlier" })).toBeNull();
  });

  it("closing keeps the thread but freezes its answers and takes their ghosts away", async () => {
    server.askChatAction.mockResolvedValue({ ok: true, turns: [TODAY_TURN], more: false });
    server.askAction.mockResolvedValue({ ok: true, answer: aiAnswer, turnId: TURN });
    setup();
    await openAndAsk("Can I fit study in?");
    await findCard(/^Add Study/);
    await waitFor(() => expect(seen.previews.adds).toHaveLength(2));
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => expect(seen.previews.adds).toEqual([]));
    await userEvent.click(screen.getByRole("button", { name: "Ask Orbit" }));
    expect(within(sheet()).getByText("Answer to Plan today?")).toBeVisible();
    expect(within(sheet()).getByText("Move the party later, then study.")).toBeVisible();
    expect(within(sheet()).queryByRole("button", { name: /Apply/ })).toBeNull();
    // The saved turn and the closed answer each say so.
    expect(within(sheet()).getAllByText("Ask again to use this plan.")).toHaveLength(2);
    await act(async () => {});
    expect(seen.previews.adds).toEqual([]);
    expect(server.askChatAction).toHaveBeenCalledTimes(1);
  });

  it("Review Focus 2: a hand edit after the answer freezes it, so Apply all writes nothing", async () => {
    server.askAction.mockResolvedValue({ ok: true, answer: aiAnswer, turnId: TURN });
    const { actions } = setup();
    const moved = { kind: "patch", eventId: PARTY, fields: { timing: PARTY_ITEM.timing } };
    actions.update.mockResolvedValueOnce({ ok: true, savedAt: 0, undo: moved });
    await openAndAsk("Can I fit study in?");
    expect(await within(sheet()).findByRole("button", { name: "Apply all" })).toBeVisible();
    await waitFor(() => expect(seen.previews.adds).toHaveLength(2));
    await userEvent.click(screen.getByRole("button", { name: "Move party" }));
    expect(
      await within(sheet()).findByText("Your calendar changed. Ask again to use this plan."),
    ).toBeVisible();
    expect(within(sheet()).queryByRole("button", { name: /Apply/ })).toBeNull();
    await waitFor(() => expect(seen.previews.adds).toEqual([]));
    expect(actions.batch).not.toHaveBeenCalled();
  });

  it("a hand edit saved while the question waits freezes the answer it gets", async () => {
    let finish!: (result: unknown) => void;
    server.askAction.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const { actions } = setup();
    const moved = { kind: "patch", eventId: PARTY, fields: { timing: PARTY_ITEM.timing } };
    actions.update.mockResolvedValueOnce({ ok: true, savedAt: 0, undo: moved });
    await openAndAsk("Can I fit study in?");
    await userEvent.click(screen.getByRole("button", { name: "Move party" }));
    expect(await screen.findByText("Moved")).toBeVisible();
    // The server may have read the calendar before the edit.
    await act(async () => finish({ ok: true, answer: aiAnswer, turnId: TURN }));
    expect(
      await within(sheet()).findByText("Your calendar changed. Ask again to use this plan."),
    ).toBeVisible();
    expect(within(sheet()).queryByRole("button", { name: /Apply/ })).toBeNull();
  });

  it("applying the answer's own card, and that card's Undo, leave it live", async () => {
    server.askAction.mockResolvedValue({ ok: true, answer: aiAnswer, turnId: TURN });
    const { actions } = setup();
    await openAndAsk("Can I fit study in?");
    await userEvent.click(
      within(await findCard(/^Move/)).getByRole("button", { name: /^Apply: / }),
    );
    await userEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(actions.undoBatch).toHaveBeenCalledWith(UNDO));
    expect(await within(card(/^Move/)).findByRole("button", { name: /^Apply: / })).toBeVisible();
    expect(within(sheet()).getByRole("button", { name: "Apply all" })).toBeVisible();
    expect(within(sheet()).queryByText(/calendar changed/)).toBeNull();
  });

  it("a built-in answer freezes too: after a hand edit its taps are gone", async () => {
    server.askAction.mockResolvedValue({ ok: true, answer: shouldI });
    const { actions } = setup();
    const moved = { kind: "patch", eventId: PARTY, fields: { timing: PARTY_ITEM.timing } };
    actions.update.mockResolvedValueOnce({ ok: true, savedAt: 0, undo: moved });
    await openAndAsk("Can I go to the party Saturday?");
    await within(sheet()).findByRole("button", { name: "Skip it" });
    await userEvent.click(screen.getByRole("button", { name: "Move party" }));
    expect(
      await within(sheet()).findByText("Your calendar changed. Ask again to use this plan."),
    ).toBeVisible();
    expect(within(sheet()).queryByRole("button", { name: "Skip it" })).toBeNull();
    expect(within(sheet()).queryByRole("button", { name: /^Go from/ })).toBeNull();
  });

  it("an answer that lands after the sheet closed comes back frozen", async () => {
    let finish!: (result: unknown) => void;
    server.askAction.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    setup();
    await openAndAsk("Can I fit study in?");
    await userEvent.keyboard("{Escape}");
    await act(async () => finish({ ok: true, answer: aiAnswer, turnId: TURN }));
    await userEvent.click(screen.getByRole("button", { name: "Ask Orbit" }));
    await findCard(/^Add Study/);
    expect(within(sheet()).queryByRole("button", { name: /Apply/ })).toBeNull();
    expect(within(sheet()).getByText("Ask again to use this plan.")).toBeVisible();
    expect(seen.previews.adds).toEqual([]);
  });

  it("a tap on an older answer changes the calendar: the newest freezes", async () => {
    server.askAction.mockResolvedValueOnce({ ok: true, answer: shouldI });
    server.askAction.mockResolvedValueOnce({ ok: true, answer: aiAnswer });
    setup();
    await openAndAsk("Can I go to the party Saturday?");
    await within(sheet()).findByRole("button", { name: "Skip it" });
    await userEvent.type(input(), "Can I fit study in?{Enter}");
    await within(sheet()).findByRole("button", { name: "Apply all" });
    await userEvent.click(within(sheet()).getByRole("button", { name: "Skip it" }));
    expect(
      await within(sheet()).findByText("Your calendar changed. Ask again to use this plan."),
    ).toBeVisible();
    expect(within(sheet()).queryByRole("button", { name: /Apply/ })).toBeNull();
  });

  it("Undo of an older answer's tap changes the calendar: the newest freezes", async () => {
    server.askAction.mockResolvedValueOnce({ ok: true, answer: shouldI });
    server.askAction.mockResolvedValueOnce({ ok: true, answer: aiAnswer });
    const { actions } = setup();
    await openAndAsk("Can I go to the party Saturday?");
    await userEvent.click(await within(sheet()).findByRole("button", { name: "Skip it" }));
    await userEvent.type(input(), "Can I fit study in?{Enter}");
    await within(sheet()).findByRole("button", { name: "Apply all" });
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(actions.undoBatch).toHaveBeenCalledWith(UNDO));
    await waitFor(() =>
      expect(within(sheet()).queryByRole("button", { name: /Apply/ })).toBeNull(),
    );
    expect(
      within(sheet()).getAllByText("Your calendar changed. Ask again to use this plan."),
    ).not.toHaveLength(0);
  });

  it("a chat that loads after a question was answered doesn't show that turn twice", async () => {
    server.askChatAction.mockResolvedValueOnce({ ok: false });
    server.askChatAction.mockResolvedValueOnce({ ok: true, turns: [TODAY_TURN], more: false });
    server.askAction.mockResolvedValue({ ok: true, answer: shouldI, turnId: TODAY_TURN.id });
    setup();
    await openAndAsk("Plan today?");
    await within(sheet()).findByText("Next: Presentation, Sun 9am.");
    await userEvent.keyboard("{Escape}");
    await userEvent.click(screen.getByRole("button", { name: "Ask Orbit" }));
    await waitFor(() => expect(server.askChatAction).toHaveBeenCalledTimes(2));
    await act(async () => {});
    expect(within(sheet()).getAllByText("Plan today?")).toHaveLength(1);
    expect(within(sheet()).queryByText("Answer to Plan today?")).toBeNull();
  });

  it("Clear chat asks first: Cancel keeps the chat, Delete deletes it", async () => {
    server.askChatAction.mockResolvedValue({ ok: true, turns: [TODAY_TURN], more: false });
    setup();
    await userEvent.click(screen.getByRole("button", { name: "Ask Orbit" }));
    await within(sheet()).findByText("Answer to Plan today?");
    expect(within(sheet()).queryByRole("button", { name: "New conversation" })).toBeNull();
    const confirm = () =>
      screen.getByRole("dialog", { name: "Delete the whole chat? This can't be undone." });

    await userEvent.click(within(sheet()).getByRole("button", { name: "Clear chat" }));
    await userEvent.click(within(confirm()).getByRole("button", { name: "Cancel" }));
    expect(server.clearAskChatAction).not.toHaveBeenCalled();
    expect(within(sheet()).getByText("Answer to Plan today?")).toBeVisible();

    await userEvent.click(within(sheet()).getByRole("button", { name: "Clear chat" }));
    await userEvent.click(within(confirm()).getByRole("button", { name: "Delete" }));
    expect(server.clearAskChatAction).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(within(sheet()).queryByText("Answer to Plan today?")).toBeNull());
    expect(within(sheet()).queryByRole("button", { name: "Clear chat" })).toBeNull();
    expect(await within(sheet()).findByRole("button", { name: CHIPS[1]! })).toBeVisible();
    expect(input()).toHaveFocus();
  });

  it("a Clear chat the server refused keeps the chat", async () => {
    server.askChatAction.mockResolvedValue({ ok: true, turns: [TODAY_TURN], more: false });
    server.clearAskChatAction.mockResolvedValue({ ok: false });
    setup();
    await userEvent.click(screen.getByRole("button", { name: "Ask Orbit" }));
    await within(sheet()).findByText("Answer to Plan today?");
    await userEvent.click(within(sheet()).getByRole("button", { name: "Clear chat" }));
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(server.clearAskChatAction).toHaveBeenCalledTimes(1));
    await act(async () => {});
    expect(within(sheet()).getByText("Answer to Plan today?")).toBeVisible();
  });

  it("a failed ask says so, stays for this page, and the next open doesn't load it back", async () => {
    server.askAction.mockResolvedValue({ ok: false });
    setup();
    await openAndAsk("Plan Sunday?");
    expect(await within(sheet()).findByText("Couldn't answer. Try again.")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await userEvent.click(screen.getByRole("button", { name: "Ask Orbit" }));
    expect(within(sheet()).getByText("Couldn't answer. Try again.")).toBeVisible();
    expect(server.askChatAction).toHaveBeenCalledTimes(1);
  });

  it("a follow-up sends only the question: the server reads the history from the chat", async () => {
    server.askAction.mockResolvedValue({ ok: true, answer: aiAnswer });
    setup();
    await openAndAsk("Can I fit study in?");
    await within(sheet()).findByText("Move the party later, then study.");
    server.askAction.mockResolvedValueOnce({ ok: false });
    await userEvent.type(input(), "Hm?{Enter}");
    await within(sheet()).findByText("Couldn't answer. Try again.");
    await userEvent.type(input(), "What about Sunday?{Enter}");
    expect(server.askAction).toHaveBeenLastCalledWith({ question: "What about Sunday?" });
  });

  it("a second question doesn't crash where scrollIntoView returns a promise (Chrome)", async () => {
    // jsdom has no scrollIntoView; Chrome's returns a promise, which an effect mustn't return.
    Element.prototype.scrollIntoView = () => Promise.resolve() as unknown as void;
    onTestFinished(() => {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    });
    server.askAction.mockResolvedValue({ ok: true, answer: shouldI });
    setup();
    await openAndAsk("Can I go to the party Saturday?");
    await within(sheet()).findByText("Next: Presentation, Sun 9am.");
    await userEvent.type(input(), "What about Sunday?{Enter}");
    await waitFor(() =>
      expect(within(sheet()).getAllByText("Next: Presentation, Sun 9am.")).toHaveLength(2),
    );
  });

  it("an answer arriving after Clear chat is dropped", async () => {
    let finish!: (result: unknown) => void;
    server.askAction.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    server.askAction.mockResolvedValueOnce({ ok: true, answer: shouldI });
    setup();
    await userEvent.click(screen.getByRole("button", { name: "Ask Orbit" }));
    await userEvent.type(input(), "Can I go to the party Saturday?{Enter}");
    await userEvent.click(within(sheet()).getByRole("button", { name: "Clear chat" }));
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    await act(async () => finish({ ok: true, answer: planDay }));
    expect(within(sheet()).queryByText("Today, 2 tasks fit between 2pm and 4pm.")).toBeNull();
    expect(within(sheet()).queryByRole("button", { name: "Clear chat" })).toBeNull();
    expect(ghosts()).toEqual([]);
    // The next question has no history from the cleared conversation.
    await userEvent.type(input(), "And Sunday?{Enter}");
    expect(server.askAction).toHaveBeenLastCalledWith({ question: "And Sunday?" });
  });

  it("Thinking… shows and send is disabled while asking", async () => {
    let finish!: (result: unknown) => void;
    server.askAction.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    setup();
    await openAndAsk("Plan my week");
    expect(within(sheet()).getByRole("status")).toHaveTextContent("Thinking…");
    const send = within(sheet()).getByRole("button", { name: "Ask" });
    expect(send).toBeDisabled();
    await userEvent.type(input(), "And next week?{Enter}");
    expect(server.askAction).toHaveBeenCalledTimes(1);
    await act(async () => finish({ ok: true, answer: shouldI }));
    expect(within(sheet()).queryByText("Thinking…")).toBeNull();
    expect(send).toBeEnabled();
  });

  it("a second ask while one waits is ignored, from the add bar too", async () => {
    server.askAction.mockReturnValueOnce(new Promise(() => {}));
    setup();
    await openAndAsk("Plan my week");
    const bar = screen.getByLabelText("Add something or ask Orbit");
    await userEvent.type(bar, "what should I do tonight?{Enter}");
    expect(server.askAction).toHaveBeenCalledTimes(1);
    expect(within(sheet()).queryByText("what should I do tonight?")).toBeNull();
  });

  it("the free-time chip asks as the picker", async () => {
    server.askAction.mockResolvedValue({ ok: true, answer: freeTime("any") });
    setup();
    await userEvent.click(screen.getByRole("button", { name: "Ask Orbit" }));
    await userEvent.click(await within(sheet()).findByRole("button", { name: CHIPS[0]! }));
    expect(server.askAction).toHaveBeenCalledWith({
      question: CHIPS[0],
      picker: { slotStart: null, mood: "any" },
    });
    expect(await within(sheet()).findByRole("group", { name: "Time" })).toBeVisible();
  });

  it("each card's Apply button is named by its card", async () => {
    server.askAction.mockResolvedValue({ ok: true, answer: aiAnswer });
    setup();
    await openAndAsk("Can I fit study in?");
    expect(
      await within(sheet()).findByRole("button", { name: "Apply: Add Study, Today 6pm–7pm" }),
    ).toBeVisible();
    expect(within(sheet()).getByRole("button", { name: "Apply: Add task Call Sam" })).toBeVisible();
  });

  it("an AI answer's message renders as text", async () => {
    server.askAction.mockResolvedValue({ ok: true, answer: aiAnswer });
    setup();
    await openAndAsk("Can I fit study in?");
    expect(await within(sheet()).findByText("Say <b>hi</b> to Sam.")).toBeVisible();
    expect(within(sheet()).getByText("Move the party later, then study.")).toBeVisible();
    expect(within(sheet()).getByRole("heading", { name: "Doesn't fit" })).toBeVisible();
    expect(
      within(card(/^Add Study/)).getByText("Also: Move Jordan's party to Today 8pm–9pm"),
    ).toBeVisible();
  });

  it("a card that needs another applies both in one batch", async () => {
    server.askAction.mockResolvedValue({ ok: true, answer: aiAnswer });
    const { actions } = setup();
    await openAndAsk("Can I fit study in?");
    await userEvent.click(
      within(await findCard(/^Add Study/)).getByRole("button", { name: /^Apply: / }),
    );
    expect(actions.batch).toHaveBeenCalledTimes(1);
    expect(actions.batch).toHaveBeenCalledWith({ steps: [MOVE_STEP, STUDY_STEP] });
    expect(within(card(/^Add Study/)).getByText("Added Study, Today 6pm")).toBeVisible();
    expect(within(card(/^Move/)).getByText("Now from 8pm to 9pm")).toBeVisible();
    expect(within(card(/^Move/)).queryByRole("button", { name: /^Apply: / })).toBeNull();
    // One card is left, so there is nothing to apply all of.
    expect(within(sheet()).queryByRole("button", { name: "Apply all" })).toBeNull();
    await userEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(actions.undoBatch).toHaveBeenCalledTimes(1));
  });

  it("once its need is applied, the card applies alone", async () => {
    server.askAction.mockResolvedValue({ ok: true, answer: aiAnswer });
    const { actions } = setup();
    await openAndAsk("Can I fit study in?");
    await userEvent.click(
      within(await findCard(/^Move/)).getByRole("button", { name: /^Apply: / }),
    );
    expect(actions.batch).toHaveBeenLastCalledWith({ steps: [MOVE_STEP] });
    expect(within(card(/^Add Study/)).queryByText(/^Also:/)).toBeNull();
    await userEvent.click(within(card(/^Add Study/)).getByRole("button", { name: /^Apply: / }));
    expect(actions.batch).toHaveBeenLastCalledWith({ steps: [STUDY_STEP] });
    expect(actions.batch).toHaveBeenCalledTimes(2);
  });

  it("an Undo from the toast brings the card back, and the card that needs it applies both again", async () => {
    server.askAction.mockResolvedValue({ ok: true, answer: aiAnswer });
    const { actions } = setup();
    await openAndAsk("Can I fit study in?");
    await userEvent.click(
      within(await findCard(/^Move/)).getByRole("button", { name: /^Apply: / }),
    );
    expect(actions.batch).toHaveBeenLastCalledWith({ steps: [MOVE_STEP] });
    await userEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(actions.undoBatch).toHaveBeenCalledWith(UNDO));
    expect(await within(card(/^Move/)).findByRole("button", { name: /^Apply: / })).toBeVisible();
    expect(within(card(/^Move/)).queryByText("Now from 8pm to 9pm")).toBeNull();
    expect(
      within(card(/^Add Study/)).getByText("Also: Move Jordan's party to Today 8pm–9pm"),
    ).toBeVisible();
    await userEvent.click(within(card(/^Add Study/)).getByRole("button", { name: /^Apply: / }));
    expect(actions.batch).toHaveBeenLastCalledWith({ steps: [MOVE_STEP, STUDY_STEP] });
  });

  it("a failed Undo leaves the cards taken", async () => {
    server.askAction.mockResolvedValue({ ok: true, answer: aiAnswer });
    const { actions } = setup();
    actions.undoBatch.mockResolvedValueOnce({ ok: false, error: "x" });
    await openAndAsk("Can I fit study in?");
    await userEvent.click(
      within(await findCard(/^Move/)).getByRole("button", { name: /^Apply: / }),
    );
    await userEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(actions.undoBatch).toHaveBeenCalledTimes(1));
    await act(async () => {});
    expect(within(card(/^Move/)).getByText("Now from 8pm to 9pm")).toBeVisible();
    expect(within(card(/^Move/)).queryByRole("button", { name: /^Apply: / })).toBeNull();
  });

  it("after a follow-up, an older AI answer's cards are text only: they were checked against another calendar", async () => {
    server.askAction.mockResolvedValue({ ok: true, answer: aiAnswer });
    setup();
    await openAndAsk("Plan my Saturday");
    await findCard(/^Add Study/);
    await userEvent.type(input(), "What about Sunday instead?{Enter}");
    await waitFor(() =>
      expect(within(sheet()).getAllByRole("listitem", { name: /^Add Study/ })).toHaveLength(2),
    );
    const [older, newer] = within(sheet()).getAllByRole("listitem", { name: /^Add Study/ });
    expect(within(older!).queryByRole("button")).toBeNull();
    expect(within(older!).getByText(/^Also:/)).toBeVisible();
    expect(within(newer!).getByRole("button", { name: /^Apply: / })).toBeVisible();
    expect(within(sheet()).getAllByRole("button", { name: "Apply all" })).toHaveLength(1);
    expect(within(sheet()).getAllByText("Ask again to use this plan.")).toHaveLength(1);
  });

  it("Apply all applies every unapplied card once", async () => {
    server.askAction.mockResolvedValue({ ok: true, answer: aiAnswer });
    const { actions } = setup();
    await openAndAsk("Can I fit study in?");
    await userEvent.click(await within(sheet()).findByRole("button", { name: "Apply all" }));
    expect(actions.batch).toHaveBeenCalledTimes(1);
    expect(actions.batch).toHaveBeenCalledWith({
      steps: [
        MOVE_STEP,
        STUDY_STEP,
        { op: "addTask", input: { text: "Call Sam", lifeAreaId: null } },
      ],
    });
    expect(within(sheet()).queryByRole("button", { name: /^Apply/ })).toBeNull();
    expect(within(sheet()).getByText("Added to Inbox: Call Sam")).toBeVisible();
  });

  it("moves and adds of the newest AI answer show as ghosts; applied ones don't", async () => {
    server.askAction.mockResolvedValue({ ok: true, answer: aiAnswer });
    setup();
    await openAndAsk("Can I fit study in?");
    await waitFor(() =>
      expect(ghosts()).toEqual(["Study6pm to 7pm", "Jordan's party8pm to 9pmmoved from 7pm"]),
    );
    await userEvent.click(within(card(/^Move/)).getByRole("button", { name: /^Apply: / }));
    expect(ghosts()).toEqual(["Study6pm to 7pm"]);
    expect(seen.previews.leaving).toEqual([]);
  });

  describe("going to the plan", () => {
    const addAt = (date: string) =>
      answer({
        intent: "ai",
        lines: ["Plan."],
        actions: [
          {
            label: "Add",
            kind: "add_event",
            event: {
              title: "Gym",
              start: at(date, 9 * 60),
              end: at(date, 10 * 60),
              lifeAreaId: GYM,
            },
          },
        ],
      });

    it("an AI answer changing another day pushes that day; one on screen pushes nothing", async () => {
      server.askAction.mockResolvedValue({ ok: true, answer: addAt("2026-12-11") });
      setup();
      await openAndAsk("Plan?");
      await waitFor(() => expect(router.push).toHaveBeenCalledWith("/?date=2026-12-11"));
      cleanup();
      router.push.mockReset();

      server.askAction.mockResolvedValue({ ok: true, answer: addAt("2026-12-09") });
      setup();
      await openAndAsk("Plan?");
      await screen.findByText("Plan.");
      expect(router.push).not.toHaveBeenCalled();
    });

    it("scrolls to the topmost preview even when the page draws it after a long wait", async () => {
      const scrolled = vi.fn(function (this: Element, _arg?: unknown) {});
      const original = Element.prototype.scrollIntoView;
      Element.prototype.scrollIntoView = scrolled;
      onTestFinished(() => {
        Element.prototype.scrollIntoView = original;
      });
      server.askAction.mockResolvedValue({ ok: true, answer: addAt("2026-12-11") });
      setup();
      await openAndAsk("Plan?");
      await waitFor(() => expect(router.push).toHaveBeenCalled());
      await new Promise((r) => setTimeout(r, 600)); // slower than the old 400ms wait
      const upper = document.createElement("div");
      upper.dataset.preview = "";
      document.body.append(upper);
      await waitFor(() => {
        const call = scrolled.mock.calls.findIndex(
          (c) => (c[0] as { block?: string } | undefined)?.block === "center",
        );
        expect(call).toBeGreaterThanOrEqual(0);
        expect(scrolled.mock.contexts[call]).toBe(upper);
      });
      upper.remove();
    });

    it("an answer that arrives frozen by a hand edit does not navigate", async () => {
      let finish!: (result: unknown) => void;
      server.askAction.mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      const { actions } = setup();
      const moved = { kind: "patch", eventId: PARTY, fields: { timing: PARTY_ITEM.timing } };
      actions.update.mockResolvedValueOnce({ ok: true, savedAt: 0, undo: moved });
      await openAndAsk("Plan?");
      await userEvent.click(screen.getByRole("button", { name: "Move party" }));
      expect(await screen.findByText("Moved")).toBeVisible();
      await act(async () => finish({ ok: true, answer: addAt("2026-12-11"), turnId: TURN }));
      await within(sheet()).findByText("Your calendar changed. Ask again to use this plan.");
      expect(router.push).not.toHaveBeenCalled();
    });

    it("a rules answer never navigates", async () => {
      server.askAction.mockResolvedValue({
        ok: true,
        answer: { ...addAt("2026-12-11"), intent: "plan_day" },
      });
      setup();
      await openAndAsk("Plan?");
      await screen.findByText("Plan.");
      expect(router.push).not.toHaveBeenCalled();
    });
  });

  it("previews carry the event's title, area and old place; what moves or is skipped leaves", async () => {
    const GYM_KEY = "event:gym";
    const gym = {
      target: { kind: "event", id: PARTY },
      itemKey: GYM_KEY,
      title: "Gym",
      lifeAreaId: GYM,
    } as const;
    const friday = { start: at("2026-12-11", 15 * 60), end: at("2026-12-11", 16 * 60) };
    const move = (label: string, to: typeof friday) => ({
      label,
      kind: "edit_event" as const,
      ...gym,
      ...to,
      was: friday,
    });
    const reply = (actions: AskAnswer["actions"]) =>
      server.askAction.mockResolvedValue({
        ok: true,
        answer: answer({ intent: "ai", lines: ["Plan."], actions }),
      });
    const sat = { start: at("2026-12-12", 9 * 60), end: at("2026-12-12", 10 * 60) };
    const friLater = { start: at("2026-12-11", 17 * 60), end: at("2026-12-11", 18 * 60) };
    const room = (over: Partial<AskAnswer["actions"][number]>) =>
      ({ label: "x", ...over }) as AskAnswer["actions"][number];
    const previewAdd = (date: string, start: number, end: number, movedFrom: string | null) => ({
      date,
      start,
      end,
      title: "Gym",
      lifeAreaId: GYM,
      overlaps: false,
      movedFrom,
    });

    reply([move("Move Gym to Sat", sat)]);
    setup();
    await openAndAsk("Plan?");
    await waitFor(() =>
      expect(seen.previews).toEqual({
        adds: [previewAdd("2026-12-12", 540, 600, "Fri 3pm")],
        leaving: [{ key: GYM_KEY, date: "2026-12-11" }],
      }),
    );
    await userEvent.click(within(sheet()).getByRole("button", { name: "Close" }));
    cleanup();

    reply([move("Move Gym later", friLater)]);
    setup();
    await openAndAsk("Plan?");
    await waitFor(() =>
      expect(seen.previews.adds).toEqual([previewAdd("2026-12-11", 1020, 1080, "3pm")]),
    );
    await userEvent.click(within(sheet()).getByRole("button", { name: "Close" }));
    cleanup();

    reply([
      room({
        kind: "cancel_event",
        ...gym,
        label: "Skip Gym",
        was: friday,
        followUp: null,
      } as never),
    ]);
    setup();
    await openAndAsk("Plan?");
    await waitFor(() =>
      expect(seen.previews).toEqual({
        adds: [],
        leaving: [{ key: GYM_KEY, date: "2026-12-11" }],
      }),
    );
  });

  describe("plan tabs", () => {
    const block = (title: string, hour: number) => ({
      label: `Add ${title}`,
      kind: "add_event" as const,
      event: {
        title,
        start: at("2026-12-09", hour * 60),
        end: at("2026-12-09", hour * 60 + 60),
        lifeAreaId: null,
      },
    });
    const versions = answer({
      intent: "ai",
      lines: ["Two ways."],
      plans: [
        { name: "Go out", actions: [block("Party", 18)], misfits: [] },
        { name: "Stay in and rehearse", actions: [block("Rehearse", 19)], misfits: [] },
      ],
    });
    const tab = (name: string) => within(sheet()).getByRole("button", { name });
    const titles = () => seen.previews.adds.map((a) => a.title);

    it("two plans are two toggle buttons; the second swaps cards and previews", async () => {
      server.askAction.mockResolvedValue({ ok: true, answer: versions });
      setup();
      await openAndAsk("Party or rehearse?");
      await findCard(/^Add Party/);
      expect(tab("Go out")).toHaveAttribute("aria-pressed", "true");
      expect(tab("Stay in and rehearse")).toHaveAttribute("aria-pressed", "false");
      await waitFor(() => expect(titles()).toEqual(["Party"]));
      await userEvent.click(tab("Stay in and rehearse"));
      await findCard(/^Add Rehearse/);
      expect(within(sheet()).queryByRole("listitem", { name: /^Add Party/ })).toBeNull();
      await waitFor(() => expect(titles()).toEqual(["Rehearse"]));
      expect(tab("Stay in and rehearse")).toHaveAttribute("aria-pressed", "true");
    });

    it("applying sets the other plan aside until Undo, then the other plan writes its own steps", async () => {
      server.askAction.mockResolvedValue({ ok: true, answer: versions });
      const { actions } = setup();
      await openAndAsk("Party or rehearse?");
      await userEvent.click(
        await within(sheet()).findByRole("button", { name: "Stay in and rehearse" }),
      );
      await userEvent.click(
        await within(sheet()).findByRole("button", { name: "Apply: Add Rehearse" }),
      );
      expect(tab("Go out")).toBeDisabled();
      expect(within(sheet()).getByText("You picked Stay in and rehearse")).toBeVisible();
      await userEvent.click(await screen.findByRole("button", { name: "Undo" }));
      await waitFor(() => expect(tab("Go out")).toBeEnabled());
      expect(within(sheet()).queryByText(/^You picked/)).toBeNull();
      await userEvent.click(tab("Go out"));
      await userEvent.click(
        await within(sheet()).findByRole("button", { name: "Apply: Add Party" }),
      );
      const last = actions.batch.mock.calls.at(-1)![0] as { steps: { input: { title: string } }[] };
      expect(last.steps.map((s) => s.input.title)).toEqual(["Party"]);
    });

    it("an answer without plans shows no plan buttons", async () => {
      server.askAction.mockResolvedValue({ ok: true, answer: aiAnswer });
      setup();
      await openAndAsk("Can I fit study in?");
      await findCard(/^Add Study/);
      expect(within(sheet()).queryByRole("button", { pressed: true })).toBeNull();
    });

    it("an older answer's tabs switch its text but don't move the calendar", async () => {
      const elsewhere = answer({
        intent: "ai",
        lines: ["Two days."],
        plans: [
          { name: "Today", actions: [block("Party", 18)], misfits: [] },
          {
            name: "Friday",
            actions: [
              {
                label: "Add Rehearse",
                kind: "add_event",
                event: {
                  title: "Rehearse",
                  start: at("2026-12-11", 9 * 60),
                  end: at("2026-12-11", 10 * 60),
                  lifeAreaId: null,
                },
              },
            ],
            misfits: [],
          },
        ],
      });
      server.askAction.mockResolvedValueOnce({ ok: true, answer: elsewhere });
      server.askAction.mockResolvedValueOnce({ ok: true, answer: aiAnswer });
      setup();
      await openAndAsk("Today or Friday?");
      await findCard(/^Add Party/);
      await userEvent.type(input(), "Can I fit study in?{Enter}");
      await findCard(/^Add Study/);
      await userEvent.click(tab("Friday"));
      await findCard(/^Add Rehearse/);
      expect(router.push).not.toHaveBeenCalled();
    });

    it("a not-live answer's tabs still switch the text but offer no Apply", async () => {
      server.askAction.mockResolvedValue({ ok: true, answer: versions });
      setup();
      await openAndAsk("Party or rehearse?");
      await findCard(/^Add Party/);
      await userEvent.keyboard("{Escape}");
      await userEvent.click(screen.getByRole("button", { name: "Ask Orbit" }));
      await userEvent.click(tab("Stay in and rehearse"));
      await findCard(/^Add Rehearse/);
      expect(within(sheet()).queryByRole("button", { name: /Apply/ })).toBeNull();
    });
  });

  describe("on a phone the sheet collapses to a bar", () => {
    const phone = (matches: boolean) => {
      window.matchMedia = ((query: string) => ({
        matches: matches && query === "(max-width: 760px)",
      })) as never;
      onTestFinished(() => {
        // @ts-expect-error jsdom has none
        delete window.matchMedia;
      });
    };
    const block = (title: string, hour: number) => ({
      label: `Add ${title}`,
      kind: "add_event" as const,
      event: {
        title,
        start: at("2026-12-09", hour * 60),
        end: at("2026-12-09", hour * 60 + 60),
        lifeAreaId: null,
      },
    });
    const two = answer({
      intent: "ai",
      lines: ["Two."],
      actions: [block("Study", 18), block("Read", 20)],
    });
    const plans = answer({
      intent: "ai",
      lines: ["Two ways."],
      plans: [
        { name: "Go out", actions: [block("Party", 18)], misfits: [] },
        { name: "Stay in", actions: [block("Rehearse", 19)], misfits: [] },
      ],
    });
    const bar = () => screen.getByRole("region", { name: "Answer" });

    it("two cards fold into a bar: Apply all is one batch, then All applied; the text expands", async () => {
      phone(true);
      server.askAction.mockResolvedValue({ ok: true, answer: two });
      const { actions } = setup();
      await openAndAsk("Plan?");
      expect(await within(bar()).findByText("2 changes")).toBeVisible();
      expect(input()).not.toBeVisible();
      await waitFor(() => expect(seen.previews.adds).toHaveLength(2));
      await userEvent.click(within(bar()).getByRole("button", { name: "Apply all" }));
      expect(await within(bar()).findByText("All applied")).toBeVisible();
      expect(actions.batch).toHaveBeenCalledTimes(1);
      await userEvent.click(within(bar()).getByText("All applied"));
      expect(screen.queryByRole("region", { name: "Answer" })).toBeNull();
      expect(input()).toBeVisible();
    });

    it("the count is a button: Enter on it expands the sheet and focuses the input", async () => {
      phone(true);
      server.askAction.mockResolvedValue({ ok: true, answer: two });
      setup();
      await openAndAsk("Plan?");
      await within(bar()).findByText("2 changes");
      const show = within(bar()).getByRole("button", { name: "Show answer: 2 changes" });
      expect(show).toHaveFocus();
      await userEvent.keyboard("{Enter}");
      expect(screen.queryByRole("region", { name: "Answer" })).toBeNull();
      await waitFor(() => expect(input()).toHaveFocus());
    });

    it("Next plan switches the plan and reads its name", async () => {
      phone(true);
      server.askAction.mockResolvedValue({ ok: true, answer: plans });
      setup();
      await openAndAsk("Party or stay in?");
      expect(await within(bar()).findByText("Go out")).toBeVisible();
      expect(within(bar()).getByText("1 change")).toBeVisible();
      await waitFor(() => expect(seen.previews.adds.map((a) => a.title)).toEqual(["Party"]));
      await userEvent.click(within(bar()).getByRole("button", { name: "Next plan" }));
      expect(await within(bar()).findByText("Stay in")).toBeVisible();
      await waitFor(() => expect(seen.previews.adds.map((a) => a.title)).toEqual(["Rehearse"]));
      await userEvent.click(within(bar()).getByRole("button", { name: "Apply all" }));
      await within(bar()).findByText("All applied");
      expect(within(bar()).getByRole("button", { name: "Next plan" })).toBeDisabled();
      expect(await screen.findByText("Applied 1 change")).toBeVisible();
    });

    it("the Ask Orbit button opens the folded sheet again", async () => {
      phone(true);
      server.askAction.mockResolvedValue({ ok: true, answer: two });
      setup();
      await openAndAsk("Plan?");
      await within(bar()).findByText("2 changes");
      await userEvent.click(screen.getByRole("button", { name: "Ask Orbit" }));
      expect(screen.queryByRole("region", { name: "Answer" })).toBeNull();
      expect(input()).toBeVisible();
    });

    it("an answer with nothing on the calendar keeps the sheet open", async () => {
      phone(true);
      server.askAction.mockResolvedValue({
        ok: true,
        answer: answer({
          intent: "ai",
          lines: ["Noted."],
          actions: [
            { label: "Add task Call Sam", kind: "add_task", title: "Call Sam", lifeAreaId: null },
          ],
        }),
      });
      setup();
      await openAndAsk("Remind me to call Sam");
      await findCard(/^Add task Call Sam/);
      expect(screen.queryByRole("region", { name: "Answer" })).toBeNull();
    });

    it("asking again expands it", async () => {
      phone(true);
      server.askAction.mockResolvedValue({ ok: true, answer: two });
      setup();
      await openAndAsk("Plan?");
      await within(bar()).findByText("2 changes");
      server.askAction.mockReturnValue(new Promise(() => {}));
      await userEvent.click(screen.getByRole("textbox", { name: "Add something or ask Orbit" }));
      await userEvent.keyboard("Coffee?{Enter}");
      await waitFor(() => expect(screen.queryByRole("region", { name: "Answer" })).toBeNull());
    });

    it("an answer with no cards keeps the sheet open", async () => {
      phone(true);
      server.askAction.mockResolvedValue({
        ok: true,
        answer: answer({ intent: "ai", lines: ["Nothing to change."] }),
      });
      setup();
      await openAndAsk("Plan?");
      await within(sheet()).findByText("Nothing to change.");
      expect(screen.queryByRole("region", { name: "Answer" })).toBeNull();
    });

    it("on a laptop nothing collapses", async () => {
      phone(false);
      server.askAction.mockResolvedValue({ ok: true, answer: two });
      setup();
      await openAndAsk("Plan?");
      await findCard(/^Add Study/);
      expect(screen.queryByRole("region", { name: "Answer" })).toBeNull();
    });
  });

  it("the fallback note shows with a rules answer", async () => {
    const note = "Orbit's AI didn't answer, so here's the built-in answer.";
    server.askAction.mockResolvedValue({ ok: true, answer: { ...shouldI, note } });
    setup();
    await openAndAsk("Can I go to the party Saturday?");
    expect(await within(sheet()).findByText(note)).toBeVisible();
    await userEvent.type(input(), "Really?{Enter}");
    await waitFor(() => expect(within(sheet()).getAllByText(note)).toHaveLength(2));
  });

  it("the cap note shows once per conversation", async () => {
    const note = "You've used today's AI questions.";
    server.askAction.mockResolvedValue({ ok: true, answer: { ...shouldI, note } });
    setup();
    await openAndAsk("Can I go to the party Saturday?");
    expect(await within(sheet()).findByText(note)).toBeVisible();
    await userEvent.type(input(), "Really?{Enter}");
    await waitFor(() =>
      expect(within(sheet()).getAllByText("Next: Presentation, Sun 9am.")).toHaveLength(2),
    );
    expect(within(sheet()).getAllByText(note)).toHaveLength(1);
    // A cleared chat shows it again.
    await userEvent.click(within(sheet()).getByRole("button", { name: "Clear chat" }));
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(within(sheet()).queryByText(note)).toBeNull());
    await userEvent.type(input(), "And Sunday?{Enter}");
    expect(await within(sheet()).findByText(note)).toBeVisible();
  });

  it("has no axe violations: empty, with the saved chat, and answered", async () => {
    server.askAction.mockResolvedValue({ ok: true, answer: freeTime("any") });
    let load!: (result: unknown) => void;
    server.askChatAction.mockReturnValue(
      new Promise((resolve) => {
        load = resolve;
      }),
    );
    const { container } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Ask Orbit" }));
    await within(sheet()).findByRole("button", { name: CHIPS[0]! });
    const run = async () =>
      (
        await axe.run(container, { rules: { "color-contrast": { enabled: false } } })
      ).violations.map((v) => v.id);
    expect(await run()).toEqual([]);
    await act(async () => load({ ok: true, turns: [MONDAY_TURN, TODAY_TURN], more: true }));
    await within(sheet()).findByRole("button", { name: "Show earlier" });
    expect(await run()).toEqual([]);
    await userEvent.type(input(), "free time?{Enter}");
    await within(sheet()).findByRole("group", { name: "Time" });
    await act(async () => {});
    expect(await run()).toEqual([]);
  });
});
