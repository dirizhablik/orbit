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
const AREAS = [
  makeArea({ id: SCHOOL, name: "School" }),
  makeArea({ id: GYM, name: "Gym" }),
  makeArea({ id: FRIENDS, name: "Friends" }),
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
const optionsOf = (label: string) =>
  within(field(label))
    .getAllByRole("option")
    .map((o) => o.textContent);

describe("Also counts for", () => {
  it("lists active areas except the primary, plus Nothing else", async () => {
    await open(lecture);
    expect(field("Also counts for")).toHaveDisplayValue("Nothing else");
    expect(optionsOf("Also counts for")).toEqual(["Nothing else", "Gym", "Friends"]);
  });

  it("is saved with the primary through the editor's save", async () => {
    const { actions, user } = await open(lecture);
    await user.selectOptions(field("Also counts for"), "Gym");
    await user.keyboard("{Escape}");
    expect(actions.update).toHaveBeenCalledWith({
      target: { kind: "event", id: ID_1 },
      patch: { lifeAreaId: SCHOOL, alsoLifeAreaIds: [GYM] },
    });
    expect(actions.answerArea).not.toHaveBeenCalled();
  });

  it("goes when the primary becomes it", async () => {
    const { actions, user } = await open({ ...lecture, alsoLifeAreaIds: [GYM] });
    expect(field("Also counts for")).toHaveDisplayValue("Gym");
    await user.selectOptions(field("Area"), "Gym");
    expect(field("Also counts for")).toHaveDisplayValue("Nothing else");
    expect(optionsOf("Also counts for")).toEqual(["Nothing else", "School", "Friends"]);
    await user.keyboard("{Escape}");
    expect(actions.update).toHaveBeenCalledWith({
      target: { kind: "event", id: ID_1 },
      patch: { lifeAreaId: GYM, alsoLifeAreaIds: [] },
    });
  });

  it("goes, and hides, when the primary is cleared", async () => {
    const { actions, user } = await open({ ...lecture, alsoLifeAreaIds: [GYM] });
    await user.selectOptions(field("Area"), "No area");
    expect(within(card()).queryByLabelText("Also counts for")).toBeNull();
    await user.keyboard("{Escape}");
    expect(actions.update).toHaveBeenCalledWith({
      target: { kind: "event", id: ID_1 },
      patch: { lifeAreaId: null, alsoLifeAreaIds: [] },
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
    await user.selectOptions(field("Also counts for"), "Friends");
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
