import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));

import { TodayView } from "@/components/calendar/today-view";
import { EditorProvider } from "@/components/editor/editor-provider";
import type { CalendarDay, CalendarItem } from "@/modules/events/domain";
import type { Instant, LifeAreaId, LocalDate, TimeZoneId } from "@/modules/shared/domain";
import { makeArea } from "../unit/fixtures";

const NY = "America/New_York" as TimeZoneId;
const DATE = "2026-12-08" as LocalDate;
const SCHOOL = "00000000-0000-4000-8000-000000000001" as LifeAreaId;
const GYM = "00000000-0000-4000-8000-000000000002" as LifeAreaId;
const FRIENDS = "00000000-0000-4000-8000-000000000003" as LifeAreaId;
const OLD = "00000000-0000-4000-8000-000000000004" as LifeAreaId;
const HEALTH = "00000000-0000-4000-8000-000000000005" as LifeAreaId;
const AREAS = [
  makeArea({ id: SCHOOL, name: "School" }),
  makeArea({ id: GYM, name: "Gym" }),
  makeArea({ id: FRIENDS, name: "Friends" }),
  makeArea({ id: HEALTH, name: "Health" }),
  makeArea({ id: OLD, name: "Old", archivedAt: "2026-11-01T00:00:00Z" as Instant }),
];
const ID_1 = "11111111-1111-4111-8111-111111111111";
const SERIES_ID = "22222222-2222-4222-8222-222222222222";
const UNDO = { kind: "patch", eventId: ID_1, fields: { title: "Lecture" } } as const;

const lecture: CalendarItem = {
  key: "event:1",
  kind: "event",
  title: "Lecture",
  timing: {
    kind: "timed",
    start: "2026-12-08T14:00:00Z" as Instant, // 9–10am New York
    end: "2026-12-08T15:00:00Z" as Instant,
  },
  lifeAreaId: SCHOOL,
  alsoLifeAreaIds: [],
  areaGuess: null,
  origin: null,
  sourceColor: null,
  location: null,
  notes: null,
  meetingLink: null,
  busy: true,
  ref: { kind: "event", id: ID_1 as never },
  repeat: null,
  rule: null,
  firstOfSeries: false,
  overdue: false,
  task: null,
};

function fakeActions() {
  return {
    create: vi.fn(async () => ({
      ok: true as const,
      savedAt: 0,
      id: ID_1 as never,
      undo: { kind: "delete" as const, eventId: ID_1 as never },
    })),
    update: vi.fn(async () => ({ ok: true as const, savedAt: 0, undo: UNDO as never })),
    delete: vi.fn(),
    undo: vi.fn(),
    answerArea: vi.fn(async () => ({ ok: true as const, savedAt: 0, updated: 1 })),
    addTask: vi.fn(),
    updateTask: vi.fn(),
    setTaskDone: vi.fn(),
    deleteTask: vi.fn(),
    undoTask: vi.fn(),
    schedule: vi.fn(),
    addFromBar: vi.fn(),
    previewAdd: vi.fn(),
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
  };
}

function renderToday(item: CalendarItem) {
  const actions = fakeActions();
  const day: CalendarDay = { date: DATE, allDay: [], timed: [item], due: [] };
  const { container } = render(
    <EditorProvider actions={actions}>
      <TodayView
        date={DATE}
        today={DATE}
        now={Date.parse("2026-12-08T13:00:00Z")}
        day={day}
        dueDays={[]}
        showDue={false}
        tasks={{ needsTime: [], slots: {}, canvas: [], asOf: 0 }}
        areas={AREAS}
        asOf={0}
        zone={NY}
        timeFormat="12h"
        windowNotes={{ before: null, after: null }}
      />
    </EditorProvider>,
  );
  return { actions, container, user: userEvent.setup() };
}

async function open(item: CalendarItem) {
  const rendered = renderToday(item);
  await rendered.user.click(screen.getByRole("button", { name: new RegExp(`^${item.title},`) }));
  return rendered;
}

const card = () => screen.getByRole("dialog");
const field = (label: string) => within(card()).getByLabelText(label);

const ADD = "Add an area this also counts for";
const extrasRow = (scope = card()) => within(scope).getByRole("group", { name: "Also counts for" });
const chips = (scope = card()) =>
  within(extrasRow(scope))
    .queryAllByRole("button", { name: /^Remove / })
    .map((b) => b.getAttribute("aria-label"));
const offered = async (user: ReturnType<typeof userEvent.setup>, scope = card()) => {
  await user.click(within(scope).getByRole("button", { name: ADD }));
  const names = screen.getAllByRole("menuitem").map((i) => i.textContent);
  await user.keyboard("{Escape}"); // closes only the menu
  return names;
};
const addExtra = async (user: ReturnType<typeof userEvent.setup>, name: string, scope = card()) => {
  await user.click(within(scope).getByRole("button", { name: ADD }));
  await user.click(screen.getByRole("menuitem", { name }));
};

describe("Also counts for", () => {
  it("adds School, Friends and Health; closing saves all three", async () => {
    const { actions, user } = await open(lecture);
    expect(chips()).toEqual([]);
    expect(await offered(user)).toEqual(["Gym", "Friends", "Health"]);
    expect(screen.getAllByRole("dialog").map((d) => d.getAttribute("aria-label"))).toEqual([
      "Edit event",
    ]);
    await addExtra(user, "Friends");
    await addExtra(user, "Health");
    // A pick in the portaled menu neither closes the card nor reaches the day's empty time.
    expect(screen.getAllByRole("dialog").map((d) => d.getAttribute("aria-label"))).toEqual([
      "Edit event",
    ]);
    expect(document.querySelector("[data-draft-block]")).toBeNull();
    expect(actions.update).not.toHaveBeenCalled();
    expect(chips()).toEqual(["Remove Friends", "Remove Health"]);
    expect(await offered(user)).toEqual(["Gym"]);
    await user.keyboard("{Escape}");
    expect(actions.update).toHaveBeenCalledOnce();
    expect(actions.update).toHaveBeenCalledWith({
      target: { kind: "event", id: ID_1 },
      patch: { lifeAreaId: SCHOOL, alsoLifeAreaIds: [FRIENDS, HEALTH] },
    });
    expect(actions.answerArea).not.toHaveBeenCalled();
  });

  it("× removes an extra; picking an extra as the main removes it from the extras", async () => {
    const { actions, user } = await open({ ...lecture, alsoLifeAreaIds: [GYM, FRIENDS] });
    expect(chips()).toEqual(["Remove Gym", "Remove Friends"]);
    await user.click(within(card()).getByRole("button", { name: "Remove Gym" }));
    expect(chips()).toEqual(["Remove Friends"]);
    // Focus moves to the next chip's ×, else the previous one's, else + Add.
    expect(within(card()).getByRole("button", { name: "Remove Friends" })).toHaveFocus();
    await user.click(within(card()).getByRole("button", { name: "Remove Friends" }));
    expect(within(card()).getByRole("button", { name: ADD })).toHaveFocus();
    await user.selectOptions(field("Area"), "Friends");
    expect(chips()).toEqual([]);
    expect(await offered(user)).toEqual(["School", "Gym", "Health"]);
    await user.keyboard("{Escape}");
    expect(actions.update).toHaveBeenCalledWith({
      target: { kind: "event", id: ID_1 },
      patch: { lifeAreaId: FRIENDS, alsoLifeAreaIds: [] },
    });
  });

  it("clearing the main hides the row and saves no extras", async () => {
    const { actions, user } = await open({ ...lecture, alsoLifeAreaIds: [GYM] });
    await user.selectOptions(field("Area"), "No area");
    expect(within(card()).queryByRole("group", { name: "Also counts for" })).toBeNull();
    expect(within(card()).queryByRole("button", { name: ADD })).toBeNull();
    await user.keyboard("{Escape}");
    expect(actions.update).toHaveBeenCalledWith({
      target: { kind: "event", id: ID_1 },
      patch: { lifeAreaId: null, alsoLifeAreaIds: [] },
    });
  });

  it("an archived extra still shows and can be removed, but isn't offered in + Add", async () => {
    const { actions, user } = await open({ ...lecture, alsoLifeAreaIds: [OLD] });
    expect(chips()).toEqual(["Remove Old"]);
    expect(await offered(user)).toEqual(["Gym", "Friends", "Health"]);
    await user.click(within(card()).getByRole("button", { name: "Remove Old" }));
    expect(chips()).toEqual([]);
    expect(await offered(user)).toEqual(["Gym", "Friends", "Health"]);
    await user.keyboard("{Escape}");
    expect(actions.update).toHaveBeenCalledWith({
      target: { kind: "event", id: ID_1 },
      patch: { lifeAreaId: SCHOOL, alsoLifeAreaIds: [] },
    });
  });

  it("+ Add is hidden when every active area is chosen", async () => {
    const { user } = await open({ ...lecture, alsoLifeAreaIds: [GYM, FRIENDS] });
    await addExtra(user, "Health");
    expect(within(card()).queryByRole("button", { name: ADD })).toBeNull();
    // Its button gone, focus stays in the card, on a group that shows a ring.
    expect(extrasRow()).toHaveFocus();
    expect(extrasRow()).toHaveClass("focus-visible:ring-2");
    await user.click(within(card()).getByRole("button", { name: "Remove Friends" }));
    expect(within(card()).getByRole("button", { name: "Remove Health" })).toHaveFocus();
    await user.click(within(card()).getByRole("button", { name: "Remove Gym" }));
    expect(await offered(user)).toEqual(["Gym", "Friends"]);
  });

  it("works the same in the side panel", async () => {
    const { actions, user } = await open(lecture);
    await user.click(within(card()).getByRole("button", { name: "Open details" }));
    const panel = screen.getByRole("region", { name: "Event details" });
    await addExtra(user, "Gym", panel);
    expect(chips(panel)).toEqual(["Remove Gym"]);
    await user.click(within(panel).getByRole("button", { name: "Close" }));
    expect(actions.update).toHaveBeenCalledWith({
      target: { kind: "event", id: ID_1 },
      patch: { lifeAreaId: SCHOOL, alsoLifeAreaIds: [GYM] },
    });
  });
});

describe("a new event's area", () => {
  it("isn't filled from the title: an unpicked area is sent empty for Orbit to guess", async () => {
    const { actions, user } = renderToday(lecture);
    await user.click(screen.getByRole("button", { name: "New event" }));
    await user.type(field("Title"), "Gym");
    expect(field("Area")).toHaveDisplayValue("No area");
    await user.keyboard("{Escape}");
    expect(actions.create).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Gym", lifeAreaId: null, alsoLifeAreaIds: [] }),
    );
    expect((actions.create.mock.calls[0] as unknown[])[0]).not.toHaveProperty("areaPicked");
  });

  it("sends the areas the user picked", async () => {
    const { actions, user } = renderToday(lecture);
    await user.click(screen.getByRole("button", { name: "New event" }));
    await user.type(field("Title"), "Run");
    await user.selectOptions(field("Area"), "Gym");
    await addExtra(user, "Friends");
    await user.keyboard("{Escape}");
    expect(actions.create).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Run",
        lifeAreaId: GYM,
        alsoLifeAreaIds: [FRIENDS],
        areaPicked: true,
      }),
    );
  });
});

describe("Orbit isn't sure", () => {
  const unsure: CalendarItem = { ...lecture, areaGuess: "unsure" };

  it("asks; the guess answers with both areas and thanks with a toast", async () => {
    const { actions, user } = await open({ ...unsure, alsoLifeAreaIds: [GYM] });
    expect(within(card()).getByText("Orbit isn't sure.")).toBeInTheDocument();
    await user.click(within(card()).getByRole("button", { name: "School and Gym?" }));
    expect(actions.answerArea).toHaveBeenCalledWith({
      eventId: ID_1,
      lifeAreaId: SCHOOL,
      alsoLifeAreaIds: [GYM],
    });
    expect(within(card()).queryByText("Orbit isn't sure.")).toBeNull();
    expect(await screen.findByText("Sorted: Lecture → School and Gym")).toBeInTheDocument();
    // Answered, the draft holds the answer: closing saves nothing more.
    await user.keyboard("{Escape}");
    expect(actions.update).not.toHaveBeenCalled();
  });

  it("✕ leaves it unsorted: no area", async () => {
    const { actions, user } = await open(unsure);
    await user.click(within(card()).getByRole("button", { name: "Leave Lecture unsorted" }));
    expect(actions.answerArea).toHaveBeenCalledWith({
      eventId: ID_1,
      lifeAreaId: null,
      alsoLifeAreaIds: [],
    });
    expect(field("Area")).toHaveDisplayValue("No area");
  });

  it("answers a repeating event's occurrence on its series", async () => {
    const ref = {
      kind: "occurrence" as const,
      seriesId: SERIES_ID as never,
      originalStart: "2026-12-08T14:00:00Z" as Instant,
    };
    const { actions, user } = await open({ ...unsure, ref, repeat: "Weekly on Tuesday" });
    await user.click(within(card()).getByRole("button", { name: "School?" }));
    expect(actions.answerArea).toHaveBeenCalledWith({
      eventId: SERIES_ID,
      lifeAreaId: SCHOOL,
      alsoLifeAreaIds: [],
    });
  });

  it("Other moves to the area field", async () => {
    const { user } = await open(unsure);
    await user.click(within(card()).getByRole("button", { name: "Other" }));
    expect(field("Area")).toHaveFocus();
  });

  it("never offers an archived area: no question for one, the active primary alone", async () => {
    await open({ ...unsure, lifeAreaId: OLD });
    expect(within(card()).queryByText("Orbit isn't sure.")).toBeNull();
  });

  it("an archived also guess is left out of the answer", async () => {
    const { actions, user } = await open({ ...unsure, alsoLifeAreaIds: [OLD] });
    await user.click(within(card()).getByRole("button", { name: "School?" }));
    expect(actions.answerArea).toHaveBeenCalledWith({
      eventId: ID_1,
      lifeAreaId: SCHOOL,
      alsoLifeAreaIds: [],
    });
  });

  it.each([
    ["a confident guess", "confident" as const],
    ["areas the user set", null],
  ])("says nothing on %s", async (_label, areaGuess) => {
    await open({ ...lecture, areaGuess });
    expect(within(card()).queryByText("Orbit isn't sure.")).toBeNull();
  });

  it("has no axe violations", async () => {
    const { container } = await open({ ...unsure, alsoLifeAreaIds: [GYM] });
    // jsdom has no layout, so contrast can't be measured here (e2e checks it).
    const results = await axe.run(container, { rules: { "color-contrast": { enabled: false } } });
    expect(results.violations.map((v) => v.id)).toEqual([]);
  });
});
