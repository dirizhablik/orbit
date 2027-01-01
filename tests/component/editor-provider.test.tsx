import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useLayoutEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CalendarDay, CalendarItem, RepeatRule } from "@/modules/events/domain";
import type { LifeArea } from "@/modules/life-areas/domain";
import type { Instant, LocalDate, TaskId, TimeZoneId } from "@/modules/shared/domain";

let search = "";
let path = "/";
vi.mock("next/navigation", () => ({
  usePathname: () => path,
  useSearchParams: () => new URLSearchParams(search),
}));

import {
  EditorProvider,
  useCalendarChanged,
  useEditor,
  useEditorContext,
  usePendingDays,
  useTaskList,
} from "@/components/editor/editor-provider";

const NY = "America/New_York" as TimeZoneId;
const AREAS: readonly LifeArea[] = [];
const EVENT_ID = "11111111-1111-4111-8111-111111111111";
const EVENT_ID_2 = "44444444-4444-4444-8444-444444444444";
const UNDO = { kind: "patch", eventId: EVENT_ID, fields: { title: "Lecture" } } as const;
const TASK_ID = "33333333-3333-4333-8333-333333333333" as TaskId;
const BLOCK_ID = "55555555-5555-4555-8555-555555555555";
const TASK_UNDO = {
  kind: "task_status",
  taskId: TASK_ID,
  status: "todo",
  completedAt: null,
} as const;
const LIST = [{ id: TASK_ID, title: "Buy groceries" }];

const lecture: CalendarItem = {
  key: "event:1",
  kind: "event",
  title: "Lecture",
  timing: {
    kind: "timed",
    start: "2026-12-08T14:00:00Z" as Instant,
    end: "2026-12-08T15:00:00Z" as Instant,
  },
  lifeAreaId: null,
  origin: null,
  sourceColor: null,
  location: null,
  notes: null,
  meetingLink: null,
  busy: true,
  ref: { kind: "event", id: EVENT_ID as never },
  repeat: null,
  rule: null,
  firstOfSeries: false,
  alsoLifeAreaIds: [],
  areaGuess: null,
  overdue: false,
  task: null,
};
const SERIES_ID = "22222222-2222-4222-8222-222222222222";
/** An occurrence of a weekly series (not in DAYS: the list of titles stays the lecture's). */
const gym: CalendarItem = {
  ...lecture,
  key: `event:${SERIES_ID}:2026-12-08T20:00:00Z`,
  title: "Gym",
  timing: {
    kind: "timed",
    start: "2026-12-08T20:00:00Z" as Instant,
    end: "2026-12-08T21:00:00Z" as Instant,
  },
  ref: {
    kind: "occurrence",
    seriesId: SERIES_ID as never,
    originalStart: "2026-12-08T20:00:00Z" as Instant,
  },
  repeat: "Weekly on Tuesday",
};
const WEEKLY: RepeatRule = {
  freq: "weekly",
  interval: 1,
  days: ["TU"],
  weekStart: "MO",
  end: { kind: "never" },
};
const DAILY: RepeatRule = { freq: "daily", interval: 1, end: { kind: "never" } };
/** The same occurrence once its series is loaded: the card knows its rule. */
const gymSeries: CalendarItem = { ...gym, rule: WEEKLY };
const gymFirst: CalendarItem = { ...gymSeries, firstOfSeries: true };
const due: CalendarItem = {
  ...lecture,
  key: "task:1",
  kind: "due",
  title: "Essay",
  timing: { kind: "due", at: null, date: "2026-12-08" as LocalDate },
  ref: null,
};
const DAYS: CalendarDay[] = [
  { date: "2026-12-08" as LocalDate, allDay: [], timed: [lecture], due: [due] },
  { date: "2026-12-09" as LocalDate, allDay: [], timed: [], due: [] },
];

const PROPOSAL = {
  date: "2026-12-13" as LocalDate,
  start: 600,
  end: 660,
  title: "Gym",
  lifeAreaId: null,
  overlaps: false,
  movedFrom: null,
};

const T1 = { start: "2026-12-08T20:00:00Z" as Instant, end: "2026-12-08T21:00:00Z" as Instant };
const T2 = { start: "2026-12-09T20:00:00Z" as Instant, end: "2026-12-09T21:00:00Z" as Instant };

/** A stand-in view: the calendar's titles through withPending, and buttons for the editor. */
function View() {
  useEditorContext(NY, AREAS);
  const editor = useEditor();
  const days = editor.withPending(DAYS);
  return (
    <div>
      <ul aria-label="calendar">
        {days
          .flatMap((d) => d.timed)
          .map((i) => (
            <li key={i.key}>
              <button
                aria-label={`block ${i.title}`}
                onClick={(e) => editor.select(i, e.currentTarget)}
              >
                {i.title}
              </button>
            </li>
          ))}
      </ul>
      <p data-testid="where">
        {days
          .flatMap((d) => d.timed.map((i) => `${d.date} ${(i.timing as { start: string }).start}`))
          .join("|")}
      </p>
      <button
        onClick={() =>
          editor.reschedule(
            { ...lecture, ref: null },
            { kind: "timed", start: T1.start, end: T1.end },
            () => "x",
          )
        }
      >
        reschedule unsaved
      </button>
      <p data-testid="open">{editor.open ? `${editor.open.mode} ${editor.open.item.title}` : ""}</p>
      <p data-testid="draft">{editor.draft === null ? "no draft" : editor.draft.title}</p>
      <button onClick={(e) => editor.select(lecture, e.currentTarget)}>open lecture</button>
      <button onClick={(e) => editor.select(due, e.currentTarget)}>open due</button>
      <button onClick={(e) => editor.select(gym, e.currentTarget)}>open gym</button>
      <button onClick={(e) => editor.select(gymSeries, e.currentTarget)}>open gym series</button>
      <button onClick={(e) => editor.select(gymFirst, e.currentTarget)}>open first gym</button>
      <button onClick={() => editor.change({ rule: DAILY })}>daily</button>
      <button onClick={() => editor.change({ rule: WEEKLY })}>weekly</button>
      <button onClick={() => editor.change({ rule: null })}>no repeat</button>
      <button onClick={() => editor.change({ allDay: true })}>all day</button>
      <button onClick={(e) => editor.createAt("2026-12-08" as LocalDate, 600, e.currentTarget)}>
        new
      </button>
      <button onClick={() => editor.change({ title: "Seminar" })}>rename</button>
      <button onClick={() => editor.change({ location: "Lab" })}>relocate</button>
      <button onClick={() => editor.change({ title: "Talk" })}>retitle</button>
      <button onClick={() => editor.showDetails()}>details</button>
      <button onClick={() => editor.close()}>close</button>
      <button onClick={() => editor.remove()}>delete</button>
      <button
        onClick={() =>
          editor.reschedule(
            lecture,
            { kind: "timed", start: T1.start, end: T1.end },
            () => "Moved A",
          )
        }
      >
        reschedule 1
      </button>
      <button
        onClick={() =>
          editor.reschedule(
            lecture,
            { kind: "timed", start: T2.start, end: T2.end },
            () => "Moved B",
          )
        }
      >
        reschedule 2
      </button>
    </div>
  );
}

/** A view that gets its days from the server (a prop), as Today, Week and Month do. */
function ServerView({ days, asOf }: { days: CalendarDay[]; asOf: number }) {
  useEditorContext(NY, AREAS);
  const editor = useEditor();
  const shown = usePendingDays(days, asOf);
  return (
    <div>
      <Commits titles={shown.flatMap((d) => d.timed.map((i) => i.title))} />
      <button onClick={(e) => editor.createAt("2026-12-08" as LocalDate, 600, e.currentTarget)}>
        new
      </button>
      <button onClick={() => editor.change({ title: "Seminar" })}>rename</button>
      <button onClick={() => editor.close()}>close</button>
      <p data-testid="starts">
        {shown.flatMap((d) => d.timed.map((i) => (i.timing as { start: string }).start)).join("|")}
      </p>
      <button
        onClick={() =>
          editor.reschedule(
            lecture,
            { kind: "timed", start: T1.start, end: T1.end },
            () => "Moved A",
          )
        }
      >
        reschedule 1
      </button>
    </div>
  );
}

/** What each commit drew, read in a child's layout effect, as useFlip reads the grid. */
let commits: string[] = [];
function Commits({ titles }: { titles: string[] }) {
  useLayoutEffect(() => {
    commits.push(titles.join(","));
  });
  return null;
}

function fakeActions() {
  return {
    create: vi.fn(async () => ({
      ok: true as const,
      savedAt: 0,
      id: EVENT_ID as never,
      undo: { kind: "delete" as const, eventId: EVENT_ID as never },
    })),
    update: vi.fn(async () => ({ ok: true as const, savedAt: 0, undo: UNDO as never })),
    delete: vi.fn(async () => ({ ok: true as const, savedAt: 0, undo: UNDO as never })),
    undo: vi.fn(async () => ({ ok: true as const, savedAt: 0 })),
    addTask: vi.fn(async () => ({
      ok: true as const,
      savedAt: 0,
      id: TASK_ID,
      title: "Call mom",
      undo: { kind: "task_delete" as const, taskId: TASK_ID },
    })),
    updateTask: vi.fn(async () => ({ ok: true as const, savedAt: 0, undo: TASK_UNDO as never })),
    setTaskDone: vi.fn(async () => ({ ok: true as const, savedAt: 0, undo: TASK_UNDO as never })),
    deleteTask: vi.fn(async () => ({ ok: true as const, savedAt: 0, undo: TASK_UNDO as never })),
    undoTask: vi.fn(async () => ({ ok: true as const, savedAt: 0 })),
    schedule: vi.fn(async () => ({
      ok: true as const,
      savedAt: 0,
      id: BLOCK_ID as never,
      undo: { kind: "delete" as const, eventId: BLOCK_ID as never },
    })),
    addFromBar: vi.fn(async () => ({
      ok: true as const,
      savedAt: 0,
      id: TASK_ID,
      title: "Gym",
      start: null as Instant | null,
      eventId: null as never,
      undo: { kind: "task_delete" as const, taskId: TASK_ID } as never,
    })),
    previewAdd: vi.fn(async () => ({ ok: true as const, savedAt: 0, kind: "inbox" as const })),
    skipMeal: vi.fn(),
    eatMeal: vi.fn(),
    moveMeal: vi.fn(),
    resetMeal: vi.fn(),
    undoMeal: vi.fn(),
    moveSleep: vi.fn(),
    resetSleep: vi.fn(),
    undoSleep: vi.fn(),
    batch: vi.fn(),
    undoBatch: vi.fn(),
    answerArea: vi.fn(),
  };
}

function setup(actions = fakeActions(), showView = true) {
  const ui = (view: boolean) => (
    <EditorProvider actions={actions}>{view ? <View /> : <p>another page</p>}</EditorProvider>
  );
  const result = render(ui(showView));
  return { actions, ...result, rerenderView: (view: boolean) => result.rerender(ui(view)) };
}

const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const titles = () =>
  Array.from(screen.getByRole("list", { name: "calendar" }).children).map((li) => li.textContent);

/** A promise the test settles by hand. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  search = "";
  path = "/";
});
afterEach(() => {
  vi.useRealTimers();
});

const calls = (a: ReturnType<typeof fakeActions>) => a.update.mock.calls as unknown as [unknown][];

describe("EditorProvider", () => {
  it("saves only the changed title once on close, then shows Event updated with Undo", async () => {
    const { actions } = setup();
    click("open lecture");
    expect(screen.getByTestId("open")).toHaveTextContent("card Lecture");
    click("rename");
    click("close");
    expect(screen.getByTestId("open")).toHaveTextContent("");
    expect(actions.update).toHaveBeenCalledTimes(1);
    expect(actions.update).toHaveBeenCalledWith({
      target: { kind: "event", id: EVENT_ID },
      patch: { title: "Seminar" },
    });
    expect(await screen.findByText("Event updated")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveAttribute("aria-live", "polite");

    click("Undo");
    expect(actions.undo).toHaveBeenCalledWith(UNDO);
    await waitFor(() => expect(screen.queryByText("Event updated")).not.toBeInTheDocument());
  });

  it("a saved move stays shown until the view shows days read after the write", async () => {
    const actions = fakeActions();
    actions.update.mockResolvedValueOnce({ ok: true, savedAt: 100, undo: UNDO as never });
    const ui = (days: CalendarDay[], asOf: number) => (
      <EditorProvider actions={actions}>
        <ServerView days={days} asOf={asOf} />
      </EditorProvider>
    );
    const { rerender } = render(ui(DAYS, 50));
    const at = (timing: typeof T1): CalendarDay[] =>
      DAYS.map((d, i) =>
        i === 0 ? { ...d, timed: [{ ...lecture, timing: { kind: "timed", ...timing } }] } : d,
      );
    const starts = () => screen.getByTestId("starts");

    click("reschedule 1");
    expect(await screen.findByText("Moved A")).toBeInTheDocument();
    // Saved at 100; the days shown were read at 50: the move stays shown, not a flicker back.
    expect(starts()).toHaveTextContent(T1.start);
    rerender(ui(DAYS, 90)); // another refresh, read before the write: still shown
    expect(starts()).toHaveTextContent(T1.start);

    rerender(ui(at(T1), 150)); // read after the write: the server's days take over
    expect(starts()).toHaveTextContent(T1.start);
    rerender(ui(at(T2), 160)); // a later server change shows: the overlay is gone
    expect(starts()).toHaveTextContent(T2.start);
  });

  it("a created event and its server copy never share a commit, even for a child's layout effect", async () => {
    commits = [];
    const actions = fakeActions();
    actions.create.mockResolvedValueOnce({
      ok: true,
      savedAt: 100,
      id: EVENT_ID_2 as never,
      undo: { kind: "delete", eventId: EVENT_ID_2 as never },
    });
    const ui = (days: CalendarDay[], asOf: number) => (
      <EditorProvider actions={actions}>
        <ServerView days={days} asOf={asOf} />
      </EditorProvider>
    );
    const { rerender } = render(ui(DAYS, 50));
    click("new");
    click("rename");
    click("close");
    expect(await screen.findByText("Event added")).toBeInTheDocument();
    const created: CalendarItem = {
      ...lecture,
      key: `event:${EVENT_ID_2}`,
      title: "Seminar",
      ref: { kind: "event", id: EVENT_ID_2 as never },
    };
    rerender(ui([{ ...DAYS[0]!, timed: [lecture, created] }, DAYS[1]!], 150));
    expect(commits.at(-1)).toBe("Lecture,Seminar");
    expect(commits.filter((c) => c === "Lecture,Seminar,Seminar")).toEqual([]);
  });

  it("while a save is pending, a re-render with the same server days gives the same days back", () => {
    const actions = fakeActions();
    actions.update.mockReturnValueOnce(new Promise(() => {}));
    const seen: CalendarDay[][] = [];
    function Probe({ days }: { days: CalendarDay[] }) {
      useEditorContext(NY, AREAS);
      const editor = useEditor();
      seen.push(usePendingDays(days, 0));
      const move = { kind: "timed", start: T1.start, end: T1.end } as const;
      return (
        <button onClick={() => editor.reschedule(lecture, move, () => "Moved A")}>move</button>
      );
    }
    const ui = () => (
      <EditorProvider actions={actions}>
        <Probe days={DAYS} />
      </EditorProvider>
    );
    const { rerender } = render(ui());
    click("move");
    const before = seen.at(-1)!;
    expect(before[0]!.timed[0]!.timing).toMatchObject({ start: T1.start });
    rerender(ui());
    expect(seen.at(-1)).toBe(before); // useFlip's data is unchanged: it measures nothing
  });

  it("returns focus to the opener on close", () => {
    setup();
    click("open lecture");
    screen.getByRole("button", { name: "rename" }).focus();
    click("close");
    expect(screen.getByRole("button", { name: "open lecture" })).toHaveFocus();
  });

  it("closing with no change saves nothing and shows no toast", async () => {
    const { actions } = setup();
    click("open lecture");
    click("close");
    await act(async () => {});
    expect(actions.update).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("Escape closes and saves", () => {
    const { actions } = setup();
    click("open lecture");
    click("relocate");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(actions.update).toHaveBeenCalledWith({
      target: lecture.ref,
      patch: { location: "Lab" },
    });
  });

  it("opening another event saves the first", () => {
    const { actions } = setup();
    click("open lecture");
    click("rename");
    click("open due");
    expect(actions.update).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("open")).toHaveTextContent("panel Essay");
  });

  it("a due item opens read-only in the panel", () => {
    setup();
    click("open due");
    expect(screen.getByTestId("open")).toHaveTextContent("panel Essay");
    expect(screen.getByTestId("draft")).toHaveTextContent("no draft");
  });

  it("Open details moves the same draft to the panel without saving", () => {
    const { actions } = setup();
    click("open lecture");
    click("rename");
    click("details");
    expect(screen.getByTestId("open")).toHaveTextContent("panel Lecture");
    expect(screen.getByTestId("draft")).toHaveTextContent("Seminar");
    expect(actions.update).not.toHaveBeenCalled();
  });

  it("a failed save says Couldn't save; Retry resends the same input", async () => {
    const actions = fakeActions();
    actions.update.mockResolvedValueOnce({ ok: false } as never);
    setup(actions);
    click("open lecture");
    click("rename");
    click("close");
    expect(await screen.findByText("Couldn't save")).toBeInTheDocument();
    expect(titles()).toEqual(["Seminar"]); // the user's value is kept

    click("Retry");
    expect(actions.update).toHaveBeenCalledTimes(2);
    expect(actions.update.mock.calls[1]).toEqual(actions.update.mock.calls[0]);
    expect(await screen.findByText("Event updated")).toBeInTheDocument();
    expect(screen.queryByText("Couldn't save")).not.toBeInTheDocument();
  });

  it("a thrown save fails the same way; Dismiss drops it and its overlay", async () => {
    const actions = fakeActions();
    actions.update.mockRejectedValueOnce(new Error("network"));
    setup(actions);
    click("open lecture");
    click("rename");
    click("close");
    expect(await screen.findByText("Couldn't save")).toBeInTheDocument();
    click("Dismiss");
    expect(screen.queryByText("Couldn't save")).not.toBeInTheDocument();
    expect(titles()).toEqual(["Lecture"]);
  });

  it("a success after a failure doesn't replace the failure toast", async () => {
    const actions = fakeActions();
    actions.update.mockResolvedValueOnce({ ok: false } as never);
    setup(actions);
    click("open lecture");
    click("rename");
    click("close");
    expect(await screen.findByText("Couldn't save")).toBeInTheDocument();
    click("open lecture");
    click("relocate");
    click("close");
    await waitFor(() => expect(actions.update).toHaveBeenCalledTimes(2));
    await act(async () => {});
    expect(screen.getByText("Couldn't save")).toBeInTheDocument();
    expect(screen.queryByText("Event updated")).not.toBeInTheDocument();
  });

  it("a newer successful save isn't masked, or overwritten on Retry, by an older failed one", async () => {
    const actions = fakeActions();
    actions.update.mockResolvedValueOnce({ ok: false } as never);
    setup(actions);
    click("open lecture");
    click("rename"); // A: "Seminar", fails
    click("close");
    expect(await screen.findByText("Couldn't save")).toBeInTheDocument();
    click("block Seminar"); // the block shows the failed value; open it from there
    click("retitle"); // B: "Talk", succeeds
    click("close");
    expect(await screen.findByText("Event updated")).toBeInTheDocument();
    // A had only the title, which B now covers: A is gone, so nothing is left to Retry.
    expect(screen.queryByText("Couldn't save")).not.toBeInTheDocument();
    expect(titles()).not.toContain("Seminar");
    expect(actions.update).toHaveBeenCalledTimes(2);
    expect(actions.update).toHaveBeenLastCalledWith({
      target: lecture.ref,
      patch: { title: "Talk" },
    });
  });

  it("a new event still being created (or failed) can't be opened, so no edit is dropped", async () => {
    const actions = fakeActions();
    actions.create.mockResolvedValueOnce({ ok: false } as never);
    setup(actions);
    click("new");
    click("rename");
    click("close");
    expect(await screen.findByText("Couldn't save")).toBeInTheDocument();
    click("block Seminar");
    expect(screen.getByTestId("open")).toHaveTextContent("");
    click("Retry");
    expect(actions.create).toHaveBeenCalledTimes(2);
    expect(await screen.findByText("Event added")).toBeInTheDocument();
  });

  it("a failed undo says Couldn't undo, with no Retry; Dismiss hides it", async () => {
    const actions = fakeActions();
    actions.undo.mockResolvedValueOnce({ ok: false } as never);
    setup(actions);
    click("open lecture");
    click("rename");
    click("close");
    await screen.findByText("Event updated");
    click("Undo");
    expect(await screen.findByText("Couldn't undo")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
    click("Dismiss");
    expect(screen.queryByText("Couldn't undo")).not.toBeInTheDocument();
    expect(actions.undo).toHaveBeenCalledTimes(1);
  });

  it("the success toast hides after about 6 seconds", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    setup();
    click("open lecture");
    click("rename");
    click("close");
    // A real macrotask inside act: the save settles and the toast's effect runs.
    await act(() => new Promise((resolve) => setImmediate(resolve)));
    await act(async () => vi.advanceTimersByTime(5999));
    expect(screen.getByText("Event updated")).toBeInTheDocument();
    await act(async () => vi.advanceTimersByTime(1));
    expect(screen.queryByText("Event updated")).not.toBeInTheDocument();
  });

  it("Review Focus 4: a save in flight shows the new title and survives navigation", async () => {
    const actions = fakeActions();
    const pending = deferred<{ ok: true; savedAt: number; undo: never }>();
    actions.update.mockReturnValueOnce(pending.promise);
    const { rerenderView } = setup(actions);
    click("open lecture");
    click("rename");

    search = "date=2026-12-09"; // "next day" while the card is open
    rerenderView(true);
    expect(actions.update).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("open")).toHaveTextContent("");
    expect(titles()).toEqual(["Seminar"]); // never the old title in between

    rerenderView(false); // the view unmounts
    await act(async () => pending.resolve({ ok: true, savedAt: 0, undo: UNDO as never }));
    expect(screen.getByText("Event updated")).toBeInTheDocument();
  });

  it("a route change closes and saves too", () => {
    const { actions, rerenderView } = setup();
    click("open lecture");
    click("rename");
    path = "/week";
    rerenderView(true);
    expect(actions.update).toHaveBeenCalledTimes(1);
  });

  it("a new event closed with an empty title is discarded", async () => {
    const { actions } = setup();
    click("new");
    expect(screen.getByTestId("open")).toHaveTextContent("card");
    click("close");
    await act(async () => {});
    expect(actions.create).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("a new event with a title is created at the half hour, shown while pending", async () => {
    const actions = fakeActions();
    const pending = deferred<Awaited<ReturnType<typeof actions.create>>>();
    actions.create.mockReturnValueOnce(pending.promise);
    setup(actions);
    click("new");
    click("rename");
    click("close");
    expect(actions.create).toHaveBeenCalledWith({
      title: "Seminar",
      timing: {
        kind: "timed",
        start: "2026-12-08T15:00:00Z",
        end: "2026-12-08T16:00:00Z",
      },
      lifeAreaId: null,
      alsoLifeAreaIds: [],
      location: null,
      meetingLink: null,
      notes: null,
      busy: true,
    });
    expect(titles()).toEqual(["Lecture", "Seminar"]);
    await act(async () =>
      pending.resolve({ ok: true, savedAt: 0, id: EVENT_ID as never, undo: UNDO as never }),
    );
    expect(screen.getByText("Event added")).toBeInTheDocument();
  });

  it("Delete deletes without saving the draft, hides the block, then Event deleted", async () => {
    const actions = fakeActions();
    const pending = deferred<{ ok: true; savedAt: number; undo: never }>();
    actions.delete.mockReturnValueOnce(pending.promise);
    setup(actions);
    click("open lecture");
    click("rename");
    click("delete");
    expect(actions.update).not.toHaveBeenCalled();
    expect(actions.delete).toHaveBeenCalledWith({ target: lecture.ref });
    expect(titles()).toEqual([]);
    await act(async () => pending.resolve({ ok: true, savedAt: 0, undo: UNDO as never }));
    expect(screen.getByText("Event deleted")).toBeInTheDocument();
  });

  describe("repeating events ask a scope", () => {
    const dialog = () => screen.queryByRole("alertdialog");

    it("closing a changed occurrence's card asks; This and following sends scope following with the toast This and following events updated", async () => {
      const { actions } = setup();
      click("open gym");
      click("rename");
      click("close");
      expect(screen.getByRole("alertdialog", { name: "Change repeating event" })).toBeVisible();
      expect(actions.update).not.toHaveBeenCalled();
      expect(screen.getByTestId("open")).toHaveTextContent("card Gym"); // open until a choice
      expect(screen.getByRole("button", { name: "This event" })).toHaveFocus();

      click("This and following events");
      expect(dialog()).toBeNull();
      expect(screen.getByTestId("open")).toHaveTextContent("");
      expect(actions.update).toHaveBeenCalledWith({
        target: gym.ref,
        patch: { title: "Seminar" },
        scope: "following",
      });
      expect(screen.getByRole("button", { name: "open gym" })).toHaveFocus();
      expect(await screen.findByText("This and following events updated")).toBeInTheDocument();
    });

    it("Cancel keeps the card open with its changes and sends nothing", async () => {
      const { actions } = setup();
      click("open gym");
      click("rename");
      click("close");
      click("Cancel");
      expect(dialog()).toBeNull();
      expect(screen.getByTestId("open")).toHaveTextContent("card Gym");
      expect(screen.getByTestId("draft")).toHaveTextContent("Seminar");
      await act(async () => {});
      expect(actions.update).not.toHaveBeenCalled();

      click("close"); // asks again, and This event saves just this one
      click("This event");
      expect(actions.update).toHaveBeenCalledWith({
        target: gym.ref,
        patch: { title: "Seminar" },
        scope: "this",
      });
      expect(await screen.findByText("Event updated")).toBeInTheDocument();
    });

    it("a one-off's card saves without asking", () => {
      const { actions } = setup();
      click("open lecture");
      click("rename");
      click("close");
      expect(dialog()).toBeNull();
      expect(actions.update).toHaveBeenCalledWith({
        target: lecture.ref,
        patch: { title: "Seminar" },
      });
    });

    it("an occurrence's card with no change closes without asking", () => {
      const { actions } = setup();
      click("open gym");
      click("close");
      expect(dialog()).toBeNull();
      expect(screen.getByTestId("open")).toHaveTextContent("");
      expect(actions.update).not.toHaveBeenCalled();
    });

    it("Delete on an occurrence asks Delete repeating event; All events sends scope all; the toast reads All events deleted", async () => {
      const { actions } = setup();
      click("open gym");
      click("delete");
      expect(screen.getByRole("alertdialog", { name: "Delete repeating event" })).toBeVisible();
      expect(actions.delete).not.toHaveBeenCalled();
      click("All events");
      expect(actions.delete).toHaveBeenCalledWith({ target: gym.ref, scope: "all" });
      expect(screen.getByTestId("open")).toHaveTextContent("");
      expect(await screen.findByText("All events deleted")).toBeInTheDocument();
    });

    it("while the dialog is open, Escape on the card, a route change or opening another event asks nothing more and saves nothing", async () => {
      const { actions, rerenderView } = setup();
      click("open gym");
      click("rename");
      click("close");

      search = "date=2026-12-09";
      rerenderView(true);
      fireEvent.click(screen.getByText("open lecture")); // aria-hidden behind the modal dialog
      expect(screen.getAllByRole("alertdialog")).toHaveLength(1);
      expect(screen.getByTestId("open")).toHaveTextContent("card Gym");

      // Escape goes to the dialog (it has focus): it cancels the question, not the card.
      fireEvent.keyDown(document.activeElement!, { key: "Escape" });
      expect(dialog()).toBeNull();
      expect(screen.getByTestId("open")).toHaveTextContent("card Gym");
      expect(screen.getByTestId("draft")).toHaveTextContent("Seminar");
      await act(async () => {});
      expect(actions.update).not.toHaveBeenCalled();
    });

    it("All day on an occurrence offers only This and following and All events", () => {
      const { actions } = setup();
      click("open gym");
      click("all day");
      click("close");
      expect(screen.queryByRole("button", { name: "This event" })).toBeNull();
      expect(screen.getByRole("button", { name: "This and following events" })).toHaveFocus();
      click("All events");
      expect(actions.update).toHaveBeenCalledWith(
        expect.objectContaining({
          scope: "all",
          patch: { timing: expect.objectContaining({ kind: "all_day" }) },
        }),
      );
    });
  });

  describe("repeat rules", () => {
    const dialog = () => screen.queryByRole("alertdialog");

    it("a one-off made Daily saves without asking, toast Event now repeats", async () => {
      const { actions } = setup();
      click("open lecture");
      click("daily");
      click("close");
      expect(dialog()).toBeNull();
      expect(actions.update).toHaveBeenCalledWith({ target: lecture.ref, patch: { rule: DAILY } });
      expect(await screen.findByText("Event now repeats")).toBeInTheDocument();
    });

    it("Does not repeat on an occurrence saves without asking, toast Event no longer repeats", async () => {
      const { actions } = setup();
      click("open gym series");
      click("no repeat");
      click("close");
      expect(dialog()).toBeNull();
      expect(actions.update).toHaveBeenCalledWith({ target: gym.ref, patch: { rule: null } });
      expect(await screen.findByText("Event no longer repeats")).toBeInTheDocument();
    });

    it("a rule change on an occurrence asks without This event; All events sends scope all", async () => {
      const { actions } = setup();
      click("open gym series");
      click("daily");
      click("close");
      expect(screen.getByRole("alertdialog", { name: "Change repeating event" })).toBeVisible();
      expect(screen.queryByRole("button", { name: "This event" })).toBeNull();
      expect(actions.update).not.toHaveBeenCalled();
      click("All events");
      expect(actions.update).toHaveBeenCalledWith({
        target: gym.ref,
        patch: { rule: DAILY },
        scope: "all",
      });
      expect(await screen.findByText("All events updated")).toBeInTheDocument();
    });

    it("on the first occurrence only All events shows", () => {
      setup();
      click("open first gym");
      click("daily");
      click("close");
      const dialogEl = screen.getByRole("alertdialog");
      const labels = Array.from(dialogEl.querySelectorAll("button")).map((b) => b.textContent);
      expect(labels).toEqual(["All events", "Cancel"]);
    });

    it("opening and closing a series' card unchanged sends nothing", async () => {
      const { actions } = setup();
      click("open gym series");
      click("close");
      await act(async () => {});
      expect(dialog()).toBeNull();
      expect(actions.update).not.toHaveBeenCalled();
    });

    it("a new event created Weekly sends rule and toasts Event added", async () => {
      const { actions } = setup();
      click("new");
      click("rename");
      click("weekly");
      click("close");
      expect(actions.create).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Seminar", rule: WEEKLY }),
      );
      expect(await screen.findByText("Event added")).toBeInTheDocument();
    });
  });

  describe("reschedule", () => {
    const where = () => screen.getByTestId("where").textContent;

    it("does nothing for an item the server doesn't have yet", () => {
      const { actions } = setup();
      click("reschedule unsaved");
      expect(actions.update).not.toHaveBeenCalled();
    });

    it("saves the new timing, shows it meanwhile (on the new day), then the given text and Undo", async () => {
      const actions = fakeActions();
      const pending = deferred<{ ok: true; savedAt: number; undo: never }>();
      actions.update.mockReturnValueOnce(pending.promise);
      setup(actions);
      click("reschedule 2");
      expect(actions.update).toHaveBeenCalledTimes(1);
      expect(actions.update).toHaveBeenCalledWith({
        target: lecture.ref,
        patch: { timing: { kind: "timed", start: T2.start, end: T2.end } },
      });
      expect(titles()).toEqual(["Lecture"]); // still one block: moved, not duplicated
      expect(where()).toBe(`2026-12-09 ${T2.start}`);
      await act(async () => pending.resolve({ ok: true, savedAt: 0, undo: UNDO as never }));
      expect(screen.getByText("Moved B")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Undo" }));
      await waitFor(() => expect(actions.undo).toHaveBeenCalledWith(UNDO));
    });

    it("a failure says Couldn't save; Retry resends and keeps the text", async () => {
      const actions = fakeActions();
      actions.update.mockResolvedValueOnce({ ok: false } as never);
      setup(actions);
      click("reschedule 1");
      expect(await screen.findByText("Couldn't save")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      expect(await screen.findByText("Moved A")).toBeInTheDocument();
      expect(actions.update).toHaveBeenCalledTimes(2);
    });

    it("saves an open card's change first", async () => {
      const { actions } = setup();
      click("open lecture");
      click("rename");
      click("reschedule 1");
      expect(actions.update).toHaveBeenCalledTimes(1); // the move waits for the title's save
      await waitFor(() => expect(actions.update).toHaveBeenCalledTimes(2));
      expect(calls(actions)[0]![0]).toEqual({
        target: lecture.ref,
        patch: { title: "Seminar" },
      });
      expect(calls(actions)[1]![0]).toMatchObject({
        patch: { timing: expect.anything() },
      });
    });

    it("Undo goes in the event's queue: a move right after Undo waits for it", async () => {
      const actions = fakeActions();
      const undone = deferred<{ ok: true; savedAt: number }>();
      actions.undo.mockReturnValueOnce(undone.promise);
      setup(actions);
      click("reschedule 1");
      expect(await screen.findByText("Moved A")).toBeInTheDocument();
      click("Undo");
      click("reschedule 2");
      expect(actions.undo).toHaveBeenCalledTimes(1);
      expect(actions.update).toHaveBeenCalledTimes(1); // the second move waits for the undo
      await act(async () => undone.resolve({ ok: true, savedAt: 0 }));
      expect(actions.update).toHaveBeenCalledTimes(2);
    });

    it("moving a created event hides its Event added Undo: undoing would delete the moved event", async () => {
      const actions = fakeActions();
      // The created event comes back as the lecture ("event:1"), then the lecture is moved.
      actions.create.mockResolvedValueOnce({
        ok: true,
        savedAt: 0,
        id: "1" as never,
        undo: { kind: "delete", eventId: "1" as never },
      });
      const moved = deferred<{ ok: true; savedAt: number; undo: never }>();
      actions.update.mockReturnValueOnce(moved.promise);
      setup(actions);
      click("new");
      click("rename");
      click("close");
      expect(await screen.findByText("Event added")).toBeInTheDocument();
      click("reschedule 1");
      expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    });

    it("a second move hides the first move's Undo: undoing it would undo over the second", async () => {
      const actions = fakeActions();
      const second = deferred<{ ok: true; savedAt: number; undo: never }>();
      setup(actions);
      click("reschedule 1");
      expect(await screen.findByText("Moved A")).toBeInTheDocument();
      actions.update.mockReturnValueOnce(second.promise);
      click("reschedule 2");
      expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
      await act(async () => second.resolve({ ok: true, savedAt: 0, undo: UNDO as never }));
      expect(screen.getByText("Moved B")).toBeInTheDocument();
    });

    it("saves of one event go one at a time, so two can't race to make the same exception", async () => {
      const actions = fakeActions();
      const first = deferred<{ ok: true; savedAt: number; undo: never }>();
      actions.update.mockReturnValueOnce(first.promise);
      setup(actions);
      click("reschedule 1");
      click("reschedule 2");
      expect(actions.update).toHaveBeenCalledTimes(1);
      await act(async () => first.resolve({ ok: false } as never));
      // A failed first save still lets the next one go.
      expect(actions.update).toHaveBeenCalledTimes(2);
    });

    it("Review Focus 4: two reschedules send two updates in order; Undo undoes the second", async () => {
      const actions = fakeActions();
      const first = deferred<{ ok: true; savedAt: number; undo: never }>();
      const second = deferred<{ ok: true; savedAt: number; undo: never }>();
      const UNDO2 = { kind: "patch", eventId: EVENT_ID, fields: { title: "second" } } as const;
      actions.update.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
      setup(actions);
      click("reschedule 1");
      click("reschedule 2");
      expect(where()).toBe(`2026-12-09 ${T2.start}`);
      const starts = () =>
        calls(actions).map(
          (c) => (c[0] as never as { patch: { timing: { start: string } } }).patch.timing.start,
        );
      // One save of an event at a time: the second waits, so they reach the server in order.
      expect(starts()).toEqual([T1.start]);
      expect(titles()).toEqual(["Lecture"]);
      await act(async () => first.resolve({ ok: true, savedAt: 0, undo: UNDO as never }));
      expect(starts()).toEqual([T1.start, T2.start]);
      expect(where()).toBe(`2026-12-09 ${T2.start}`);
      await act(async () => second.resolve({ ok: true, savedAt: 0, undo: UNDO2 as never }));
      fireEvent.click(screen.getByRole("button", { name: "Undo" }));
      await waitFor(() => expect(actions.undo).toHaveBeenCalledWith(UNDO2));
    });
  });

  describe("tasks", () => {
    const schedule = vi.fn<(e: ReturnType<typeof useEditor>) => void>();
    const groceries = { id: TASK_ID, title: "Buy groceries", lifeAreaId: null, minutes: 30 };

    /** A task list and the calendar, as Today shows them. */
    function TaskView({ asOf = 0 }: { asOf?: number }) {
      useEditorContext(NY, AREAS);
      const editor = useEditor();
      const days = editor.withPending(DAYS);
      const rows = useTaskList(LIST, asOf);
      return (
        <div>
          <ul aria-label="calendar">
            {days
              .flatMap((d) => d.timed)
              .map((i) => (
                <li key={i.key}>{i.title}</li>
              ))}
          </ul>
          <ul aria-label="tasks">
            {rows.map((t) => (
              <li key={t.id}>{t.title}</li>
            ))}
          </ul>
          <button onClick={() => schedule(editor)}>schedule</button>
          <button
            onClick={() =>
              editor.taskOp(
                "setTaskDone",
                { taskId: TASK_ID, done: true },
                TASK_ID,
                "Done: Buy groceries",
              )
            }
          >
            done
          </button>
          <button
            onClick={() =>
              editor.taskOp(
                "updateTask",
                { taskId: TASK_ID, patch: { title: "Buy milk" } },
                TASK_ID,
                "Task updated",
              )
            }
          >
            rename task
          </button>
          <button
            onClick={() =>
              editor.taskOp("addTask", { text: "Call mom" }, null, "Added to Inbox: Call mom")
            }
          >
            add task
          </button>
          <button onClick={() => editor.notify("That runs past midnight.")}>notify</button>
          <button
            onClick={() =>
              editor.taskOp(
                "addFromBar",
                { text: "gym sunday 10am", start: T2.start },
                null,
                ({ title, start }) => `Scheduled: ${title}, ${start}`,
              )
            }
          >
            add from bar at
          </button>
          <button
            onClick={() =>
              editor.taskOp(
                "addFromBar",
                { text: "essay due friday" },
                null,
                ({ title, start }) => `Added: ${title}, ${start}`,
              )
            }
          >
            add from bar
          </button>
          <button
            onClick={() =>
              editor.reschedule(
                lecture,
                { kind: "timed", start: T1.start, end: T1.end },
                () => "Moved",
              )
            }
          >
            move lecture
          </button>
          <p data-testid="proposal">{JSON.stringify(editor.proposal)}</p>
          <button onClick={() => editor.propose(PROPOSAL)}>propose</button>
          <button onClick={() => editor.propose(null)}>clear proposal</button>
        </div>
      );
    }
    const renderTasks = (actions = fakeActions()) => {
      const ui = (asOf: number) => (
        <EditorProvider actions={actions}>
          <TaskView asOf={asOf} />
        </EditorProvider>
      );
      const result = render(ui(0));
      return { actions, rerenderAt: (asOf: number) => result.rerender(ui(asOf)) };
    };
    const rows = () =>
      Array.from(screen.getByRole("list", { name: "tasks" }).children).map((li) => li.textContent);

    it("schedule draws the block at once; the toast has the given text; Undo sends the events Undo", async () => {
      const actions = fakeActions();
      const sent = deferred<Awaited<ReturnType<typeof actions.schedule>>>();
      actions.schedule.mockReturnValueOnce(sent.promise);
      schedule.mockImplementation((e) =>
        e.schedule(groceries, T2.start, "Scheduled: Buy groceries, Wed 3:00pm"),
      );
      renderTasks(actions);
      click("schedule");
      expect(actions.schedule).toHaveBeenCalledWith({ taskId: TASK_ID, start: T2.start });
      expect(titles()).toEqual(["Lecture", "Buy groceries"]);
      expect(rows()).toEqual([]); // hidden while in flight
      await act(async () =>
        sent.resolve({
          ok: true,
          savedAt: 0,
          id: BLOCK_ID as never,
          undo: { kind: "delete", eventId: BLOCK_ID as never },
        }),
      );
      expect(await screen.findByText("Scheduled: Buy groceries, Wed 3:00pm")).toBeInTheDocument();
      click("Undo");
      expect(actions.undo).toHaveBeenCalledWith({ kind: "delete", eventId: BLOCK_ID });
      expect(actions.undoTask).not.toHaveBeenCalled();
    });

    it("the new block lasts the task's minutes", () => {
      const actions = fakeActions();
      actions.schedule.mockReturnValueOnce(new Promise(() => {}));
      schedule.mockImplementation((e) => e.schedule(groceries, T2.start, "x"));
      function Probe() {
        const block = useEditor()
          .withPending(DAYS)
          .flatMap((d) => d.timed)
          .find((i) => i.title === "Buy groceries");
        return <p data-testid="block">{JSON.stringify(block ?? null)}</p>;
      }
      render(
        <EditorProvider actions={actions}>
          <TaskView />
          <Probe />
        </EditorProvider>,
      );
      click("schedule");
      const shown = JSON.parse(screen.getByTestId("block").textContent!) as CalendarItem;
      expect(shown.timing).toEqual({
        kind: "timed",
        start: T2.start,
        end: "2026-12-09T20:30:00Z",
      });
      expect(shown.task).toEqual({
        id: TASK_ID,
        done: false,
        blockStart: T2.start,
        missed: false,
      });
    });

    it("scheduling a missed task hides its old block and draws the new one", () => {
      const actions = fakeActions();
      actions.schedule.mockReturnValueOnce(new Promise(() => {}));
      schedule.mockImplementation((e) => e.schedule(groceries, T2.start, "x", lecture.key));
      renderTasks(actions);
      click("schedule");
      expect(titles()).toEqual(["Buy groceries"]);
    });

    it("a done task stays hidden until a list read after the save, then the list decides", async () => {
      const actions = fakeActions();
      actions.setTaskDone.mockResolvedValueOnce({
        ok: true,
        savedAt: 100,
        undo: TASK_UNDO as never,
      });
      const { rerenderAt } = renderTasks(actions);
      expect(rows()).toEqual(["Buy groceries"]);
      click("done");
      expect(actions.setTaskDone).toHaveBeenCalledWith({ taskId: TASK_ID, done: true });
      expect(await screen.findByText("Done: Buy groceries")).toBeInTheDocument();
      expect(rows()).toEqual([]);
      rerenderAt(90); // read before the write: still hidden
      expect(rows()).toEqual([]);
      rerenderAt(150); // read after: the list shows what the server has
      expect(rows()).toEqual(["Buy groceries"]);
    });

    it("Undo of a task op sends undoTask", async () => {
      const { actions } = renderTasks();
      click("done");
      await screen.findByText("Done: Buy groceries");
      click("Undo");
      expect(actions.undoTask).toHaveBeenCalledWith(TASK_UNDO);
      expect(actions.undo).not.toHaveBeenCalled();
    });

    it("adding a task shows its toast, and Undo deletes it", async () => {
      const { actions } = renderTasks();
      click("add task");
      expect(actions.addTask).toHaveBeenCalledWith({ text: "Call mom" });
      expect(await screen.findByText("Added to Inbox: Call mom")).toBeInTheDocument();
      expect(rows()).toEqual(["Buy groceries"]); // an add hides nothing
      click("Undo");
      expect(actions.undoTask).toHaveBeenCalledWith({ kind: "task_delete", taskId: TASK_ID });
    });

    it("a failed undoTask says Couldn't undo", async () => {
      const actions = fakeActions();
      actions.undoTask.mockResolvedValueOnce({ ok: false } as never);
      renderTasks(actions);
      click("done");
      await screen.findByText("Done: Buy groceries");
      click("Undo");
      expect(await screen.findByText("Couldn't undo")).toBeInTheDocument();
    });

    it("a later op on the task makes the schedule's Undo stale", async () => {
      const actions = fakeActions();
      actions.setTaskDone.mockReturnValueOnce(new Promise(() => {}));
      schedule.mockImplementation((e) => e.schedule(groceries, T2.start, "Scheduled: groceries"));
      renderTasks(actions);
      click("schedule");
      expect(await screen.findByText("Scheduled: groceries")).toBeInTheDocument();
      click("done");
      expect(screen.queryByText("Scheduled: groceries")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
    });

    it("a schedule that succeeds after a later op on the task started brings no Undo", async () => {
      const actions = fakeActions();
      const sent = deferred<Awaited<ReturnType<typeof actions.schedule>>>();
      actions.schedule.mockReturnValueOnce(sent.promise);
      actions.setTaskDone.mockReturnValueOnce(new Promise(() => {}));
      schedule.mockImplementation((e) => e.schedule(groceries, T2.start, "Scheduled: groceries"));
      renderTasks(actions);
      click("schedule");
      click("done");
      await act(async () =>
        sent.resolve({
          ok: true,
          savedAt: 0,
          id: BLOCK_ID as never,
          undo: { kind: "delete", eventId: BLOCK_ID as never },
        }),
      );
      expect(screen.queryByText("Scheduled: groceries")).not.toBeInTheDocument();
    });

    it("a notice a success covered doesn't come back once that success is undone", async () => {
      renderTasks();
      click("notify");
      expect(screen.getByText("That runs past midnight.")).toBeInTheDocument();
      click("done");
      expect(await screen.findByText("Done: Buy groceries")).toBeInTheDocument();
      click("Undo");
      await waitFor(() => expect(screen.queryByText("Done: Buy groceries")).toBeNull());
      expect(screen.queryByText("That runs past midnight.")).not.toBeInTheDocument();
    });

    it("a bar add with a start draws its block at once; the toast uses the server's start", async () => {
      const actions = fakeActions();
      const sent = deferred<Awaited<ReturnType<typeof actions.addFromBar>>>();
      actions.addFromBar.mockReturnValueOnce(sent.promise);
      renderTasks(actions);
      click("add from bar at");
      expect(actions.addFromBar).toHaveBeenCalledWith({ text: "gym sunday 10am", start: T2.start });
      expect(titles()).toEqual(["Lecture", "Gym"]);
      expect(rows()).toEqual(["Buy groceries"]); // an add hides nothing
      await act(async () =>
        sent.resolve({
          ok: true,
          savedAt: 0,
          id: TASK_ID,
          title: "Gym",
          start: T1.start,
          eventId: BLOCK_ID as never,
          undo: { kind: "task_add_scheduled", taskId: TASK_ID, eventId: BLOCK_ID } as never,
        }),
      );
      expect(await screen.findByText(`Scheduled: Gym, ${T1.start}`)).toBeInTheDocument();
      click("Undo");
      expect(actions.undoTask).toHaveBeenCalledWith({
        kind: "task_add_scheduled",
        taskId: TASK_ID,
        eventId: BLOCK_ID,
      });
    });

    it("the bar add's block lasts the draft's minutes", () => {
      const actions = fakeActions();
      actions.addFromBar.mockReturnValueOnce(new Promise(() => {}));
      function Probe() {
        const block = useEditor()
          .withPending(DAYS)
          .flatMap((d) => d.timed)
          .find((i) => i.title === "Gym");
        return <p data-testid="block">{JSON.stringify(block?.timing ?? null)}</p>;
      }
      render(
        <EditorProvider actions={actions}>
          <TaskView />
          <Probe />
        </EditorProvider>,
      );
      click("add from bar at");
      expect(JSON.parse(screen.getByTestId("block").textContent!)).toEqual({
        kind: "timed",
        start: T2.start,
        end: "2026-12-09T21:00:00Z",
      });
    });

    it("a bar add without a start draws nothing; its toast gets a null start", async () => {
      const actions = fakeActions();
      const sent = deferred<Awaited<ReturnType<typeof actions.addFromBar>>>();
      actions.addFromBar.mockReturnValueOnce(sent.promise);
      renderTasks(actions);
      click("add from bar");
      expect(actions.addFromBar).toHaveBeenCalledWith({ text: "essay due friday" });
      expect(titles()).toEqual(["Lecture"]);
      await act(async () =>
        sent.resolve({
          ok: true,
          savedAt: 0,
          id: TASK_ID,
          title: "Essay",
          start: null,
          eventId: null as never,
          undo: { kind: "task_delete", taskId: TASK_ID } as never,
        }),
      );
      expect(await screen.findByText("Added: Essay, null")).toBeInTheDocument();
      expect(titles()).toEqual(["Lecture"]);
    });

    it("a bar add sent with a start that the server files in the Inbox leaves no block", async () => {
      const actions = fakeActions();
      actions.addFromBar.mockResolvedValueOnce({
        ok: true,
        savedAt: 5, // after the days shown (read at 0): a saved block would stay until a refresh
        id: TASK_ID,
        title: "Gym",
        start: null,
        eventId: null as never,
        undo: { kind: "task_delete", taskId: TASK_ID } as never,
      });
      renderTasks(actions);
      click("add from bar at");
      expect(titles()).toEqual(["Lecture", "Gym"]);
      expect(await screen.findByText("Scheduled: Gym, null")).toBeInTheDocument();
      expect(titles()).toEqual(["Lecture"]);
    });

    it("a bar add the server places at another start drops the block drawn at the sent one", async () => {
      const actions = fakeActions();
      actions.addFromBar.mockResolvedValueOnce({
        ok: true,
        savedAt: 5, // after the days shown: the block at the old start would stay until a refresh
        id: TASK_ID,
        title: "Gym",
        start: T1.start, // sent T2's start; the server re-planned
        eventId: BLOCK_ID as never,
        undo: { kind: "task_add_scheduled", taskId: TASK_ID, eventId: BLOCK_ID } as never,
      });
      renderTasks(actions);
      click("add from bar at");
      expect(titles()).toEqual(["Lecture", "Gym"]);
      expect(await screen.findByText(`Scheduled: Gym, ${T1.start}`)).toBeInTheDocument();
      expect(titles()).toEqual(["Lecture"]);
    });

    it("a failed bar add says Couldn't save; Dismiss removes its block", async () => {
      const actions = fakeActions();
      actions.addFromBar.mockResolvedValueOnce({ ok: false } as never);
      renderTasks(actions);
      click("add from bar at");
      expect(await screen.findByText("Couldn't save")).toBeInTheDocument();
      click("Dismiss");
      expect(titles()).toEqual(["Lecture"]);
    });

    it("moving the added block makes the bar add's Undo stale", async () => {
      const actions = fakeActions();
      actions.update.mockReturnValueOnce(new Promise(() => {}));
      actions.addFromBar.mockResolvedValueOnce({
        ok: true,
        savedAt: 0,
        id: TASK_ID,
        title: "Gym",
        start: T2.start,
        eventId: "1" as never, // the lecture's key, event:1, stands in for the new block
        undo: { kind: "task_add_scheduled", taskId: TASK_ID, eventId: BLOCK_ID } as never,
      });
      renderTasks(actions);
      click("add from bar at");
      expect(await screen.findByText(`Scheduled: Gym, ${T2.start}`)).toBeInTheDocument();
      click("move lecture");
      expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
    });

    it("propose sets the proposal and propose(null) clears it", () => {
      renderTasks();
      expect(screen.getByTestId("proposal")).toHaveTextContent("null");
      click("propose");
      expect(JSON.parse(screen.getByTestId("proposal").textContent!)).toEqual(PROPOSAL);
      click("clear proposal");
      expect(screen.getByTestId("proposal")).toHaveTextContent("null");
    });

    it("two ops on one task reach the server in order", async () => {
      const actions = fakeActions();
      const first = deferred<{ ok: true; savedAt: number; undo: never }>();
      actions.updateTask.mockReturnValueOnce(first.promise);
      renderTasks(actions);
      click("rename task");
      click("done");
      expect(actions.updateTask).toHaveBeenCalledTimes(1);
      expect(actions.setTaskDone).not.toHaveBeenCalled();
      await act(async () => first.resolve({ ok: true, savedAt: 0, undo: TASK_UNDO as never }));
      expect(actions.setTaskDone).toHaveBeenCalledTimes(1);
      expect(await screen.findByText("Done: Buy groceries")).toBeInTheDocument();
    });
  });

  describe("revision", () => {
    /** The revision, and an Ask tap's batch beside the calendar's own saves. */
    function Revision() {
      const editor = useEditor();
      return (
        <div>
          <p data-testid="revision">{editor.revision}</p>
          <button onClick={() => void editor.batch([], "Applied", [])}>ask tap</button>
        </div>
      );
    }
    const revision = () => screen.getByTestId("revision").textContent;

    it("goes up after an event save and its Undo, not after an Ask batch nor its Undo", async () => {
      const actions = fakeActions();
      const BATCH_UNDO = { kind: "batch", steps: [] };
      actions.batch.mockResolvedValue({ ok: true, savedAt: 0, undo: BATCH_UNDO });
      actions.undoBatch.mockResolvedValue({ ok: true, savedAt: 0 });
      render(
        <EditorProvider actions={actions}>
          <View />
          <Revision />
        </EditorProvider>,
      );
      expect(revision()).toBe("0");
      click("ask tap");
      await screen.findByText("Applied");
      click("Undo");
      await waitFor(() => expect(actions.undoBatch).toHaveBeenCalledWith(BATCH_UNDO));
      await act(async () => {});
      expect(revision()).toBe("0");

      click("reschedule 1");
      await screen.findByText("Moved A");
      expect(revision()).toBe("1");
      click("Undo");
      await waitFor(() => expect(revision()).toBe("2"));
    });

    it("useCalendarChanged is a no-op outside an editor", () => {
      function Outside() {
        const changed = useCalendarChanged();
        return <button onClick={changed}>changed</button>;
      }
      render(<Outside />);
      expect(() => click("changed")).not.toThrow();
    });
  });
});
