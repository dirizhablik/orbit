import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { describe, expect, it, vi } from "vitest";
import type { CalendarItem } from "@/modules/events/domain";
import type { Habit } from "@/modules/habits/domain";
import type { AreaDetail, AreaListItem } from "@/modules/insights/domain";
import {
  AREA_PALETTE,
  type ChecklistItem,
  type LifeArea,
  type Person,
} from "@/modules/life-areas/domain";
import type { Instant, LifeAreaId, LocalDate, TimeZoneId } from "@/modules/shared/domain";

const { actions, notify, push } = vi.hoisted(() => {
  const ok = async (_: unknown) => ({ ok: true as const, savedAt: 1 });
  const names = [
    "createAreaAction",
    "updateAreaAction",
    "archiveAreaAction",
    "createHabitAction",
    "updateHabitAction",
    "deleteHabitAction",
    "toggleCheckoffAction",
    "addPersonAction",
    "updatePersonAction",
    "removePersonAction",
    "addChecklistItemAction",
    "updateChecklistItemAction",
    "removeChecklistItemAction",
    "clearDoneAction",
    "reorderChecklistAction",
    "answerTrackAction",
  ] as const;
  return {
    actions: Object.fromEntries(names.map((n) => [n, vi.fn(ok)])) as Record<
      (typeof names)[number],
      ReturnType<typeof vi.fn<(input: unknown) => Promise<{ ok: boolean; savedAt?: number }>>>
    >,
    notify: vi.fn(),
    push: vi.fn(),
  };
});
vi.mock("@/app/(app)/areas/actions", () => actions);
vi.mock("@/components/editor/editor-provider", () => ({ useEditor: () => ({ notify }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

import { AreaDetail as AreaDetailView } from "@/components/areas/area-detail";
import { AreaList } from "@/components/areas/area-list";

const ZONE = "America/New_York" as TimeZoneId;
const NOW = "2026-12-10T15:00:00.000Z" as Instant; // Thursday 10am in New York
const AREA_ID = "00000000-0000-4000-8000-0000000000a1" as LifeAreaId;
const id = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const view = { now: NOW, zone: ZONE, timeFormat: "12h" as const };

const area = (over: Partial<LifeArea> = {}): LifeArea => ({
  id: AREA_ID,
  ownerId: id(99) as LifeArea["ownerId"],
  name: "Taekwondo",
  kind: "custom",
  color: AREA_PALETTE[1]!,
  description: null,
  weight: 5,
  counts: true,
  sortOrder: 0,
  archivedAt: null,
  createdAt: NOW,
  updatedAt: NOW,
  ...over,
});

const item = (title: string, start: string, over: Partial<CalendarItem> = {}): CalendarItem => ({
  key: `k-${title}`,
  kind: "event",
  title,
  timing: {
    kind: "timed",
    start: start as Instant,
    end: new Date(Date.parse(start) + 3_600_000).toISOString() as Instant,
  },
  lifeAreaId: AREA_ID,
  origin: null,
  sourceColor: null,
  location: null,
  notes: null,
  meetingLink: null,
  busy: true,
  ref: null,
  repeat: null,
  rule: null,
  firstOfSeries: false,
  alsoLifeAreaId: null,
  areaGuess: null,
  overdue: false,
  task: null,
  ...over,
});

const habit = (n: number, title: string, over: Partial<Habit> = {}): Habit => ({
  id: id(n) as Habit["id"],
  lifeAreaId: AREA_ID,
  title,
  cadence: { kind: "per_week", times: 2 },
  counting: "events",
  keyword: null,
  active: true,
  createdAt: NOW,
  ...over,
});

const person = (n: number, name: string): Person => ({
  id: id(n) as Person["id"],
  lifeAreaId: AREA_ID,
  name,
  everyDays: 7,
  lastSeenOn: null,
  createdAt: NOW,
});

const check = (n: number, text: string, done = false, sortOrder = n): ChecklistItem => ({
  id: id(n) as ChecklistItem["id"],
  lifeAreaId: AREA_ID,
  text,
  done,
  sortOrder,
});

const SUNDAY = "2026-12-13T23:00:00.000Z" as Instant; // Sunday 6pm in New York
const span = (title: string, start: Instant) => ({
  key: `s-${title}`,
  title,
  lifeAreaId: AREA_ID,
  alsoLifeAreaId: null,
  busy: true,
  kind: "event" as const,
  start,
  end: start,
  date: "2026-12-13" as LocalDate,
});
const squares = [true, true, false, true, true, true, false, true, null];

const empty = (over: Partial<AreaDetail> = {}): AreaDetail => ({
  area: area(),
  status: null,
  thisWeek: 0,
  average: 0,
  third: null,
  comingUp: [],
  habits: [],
  people: [],
  checklist: [],
  track: null,
  ...over,
});

const full = (): AreaDetail =>
  empty({
    status: "Practice last happened 9 days ago.",
    thisWeek: 150,
    average: 300,
    third: { kind: "slipping", title: "Practice", days: 9, never: false },
    comingUp: [item("Sparring", "2026-12-11T00:00:00.000Z"), item("Regional open", SUNDAY)],
    habits: [
      {
        habit: habit(1, "Practice"),
        cadence: "Twice a week",
        lastDays: 9,
        planned: span("Practice", SUNDAY),
        checkedToday: false,
        squares,
      },
      {
        habit: habit(2, "Stretch", {
          counting: "checkoff",
          cadence: { kind: "every_days", days: 1 },
        }),
        cadence: "Every day",
        lastDays: 0,
        planned: null,
        checkedToday: true,
        squares,
      },
    ],
    people: [
      {
        person: person(3, "Coach Lee"),
        meta: "Every 7 days. Last seen 19 days ago.",
        planned: span("Lunch with Coach Lee", SUNDAY),
      },
    ],
    checklist: [check(4, "Pack gear"), check(5, "Book the bus", true), check(6, "Check weigh-in")],
    track: { key: `track:${AREA_ID}:practice`, title: "Practice", weeks: 5, perWeek: 2 },
  });

const renderDetail = (detail: AreaDetail = full()) =>
  render(<AreaDetailView detail={detail} {...view} />);

async function openMenu(label: string) {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: label }));
  return user;
}

async function noAxeViolations(container: HTMLElement) {
  // jsdom has no layout, so contrast can't be measured here (e2e checks it).
  const results = await axe.run(container, { rules: { "color-contrast": { enabled: false } } });
  expect(results.violations.map((v) => v.id)).toEqual([]);
}

describe("AreaList", () => {
  const items: AreaListItem[] = [
    {
      area: area(),
      thisWeek: 150,
      note: { kind: "slipping", title: "Practice", days: 9, never: false },
    },
    {
      area: area({
        id: id(7) as LifeAreaId,
        name: "Career",
        color: AREA_PALETTE[2]!,
        sortOrder: 1,
      }),
      thisWeek: 0,
      note: { kind: "next", title: "Interview", item: item("Interview", SUNDAY) },
    },
  ];

  it("links each area with its hours and note, the current one marked", () => {
    render(<AreaList items={items} currentId={AREA_ID} {...view} />);
    const links = screen.getAllByRole("link");
    expect(links.map((l) => l.getAttribute("href"))).toEqual([
      `/areas/${AREA_ID}`,
      `/areas/${id(7)}`,
    ]);
    expect(links[0]).toHaveAttribute("aria-current", "page");
    expect(links[1]).not.toHaveAttribute("aria-current");
    expect(links[0]).toHaveTextContent("Taekwondo");
    expect(links[0]).toHaveTextContent("2.5h this week");
    expect(links[0]).toHaveTextContent("Practice, 9 days");
    expect(links[1]).toHaveTextContent("Interview, Sun 6pm");
  });

  it("New area opens a form with a name and the palette swatches", async () => {
    actions.createAreaAction.mockResolvedValueOnce({
      ok: true,
      savedAt: 1,
      area: { id: id(8) },
    } as never);
    const user = userEvent.setup();
    render(<AreaList items={items} currentId={AREA_ID} {...view} />);
    await user.click(screen.getByRole("button", { name: "New area" }));
    const dialog = screen.getByRole("dialog", { name: "New area" });
    expect(within(dialog).getAllByRole("radio")).toHaveLength(AREA_PALETTE.length);
    await user.type(within(dialog).getByLabelText("Name"), "Music");
    await user.click(within(dialog).getAllByRole("radio")[3]!);
    await user.click(within(dialog).getByRole("button", { name: "Add area" }));
    expect(actions.createAreaAction).toHaveBeenCalledWith({
      name: "Music",
      color: AREA_PALETTE[3],
    });
    await waitFor(() => expect(push).toHaveBeenCalledWith(`/areas/${id(8)}`));
  });

  it("has no axe violations", async () => {
    const { container } = render(<AreaList items={items} currentId={AREA_ID} {...view} />);
    await noAxeViolations(container);
  });
});

describe("AreaDetail", () => {
  it("has a Count toward my day switch, on by default, that saves counts", async () => {
    actions.updateAreaAction.mockClear();
    renderDetail();
    const toggle = screen.getByRole("switch", { name: "Count toward my day" });
    expect(toggle).toBeChecked();
    expect(
      screen.getByText(
        "Off: its events still show and keep their time, but don't fill your day or Me.",
      ),
    ).toBeInTheDocument();
    await userEvent.setup().click(toggle);
    expect(actions.updateAreaAction).toHaveBeenCalledWith({ id: AREA_ID, counts: false });
    expect(toggle).not.toBeChecked();
  });

  it("turns the switch back on and says so when the save fails", async () => {
    notify.mockClear();
    actions.updateAreaAction.mockResolvedValueOnce({ ok: false });
    renderDetail();
    const toggle = screen.getByRole("switch", { name: "Count toward my day" });
    await userEvent.setup().click(toggle);
    await waitFor(() => expect(toggle).toBeChecked());
    expect(notify).toHaveBeenCalledWith("Couldn't save");
    notify.mockClear(); // later tests count its calls
  });

  it("shows the status, the three stats and Coming up", () => {
    renderDetail();
    expect(screen.getByRole("heading", { level: 2, name: "Taekwondo" })).toBeInTheDocument();
    expect(screen.getByText("Orbit:").closest("p")).toHaveTextContent(
      "Orbit: Practice last happened 9 days ago.",
    );
    const stat = (label: string) => screen.getByText(label).parentElement!;
    expect(stat("this week")).toHaveTextContent("2.5h");
    expect(stat("weekly average")).toHaveTextContent("5h");
    expect(stat("since Practice")).toHaveTextContent("9 days");
    const up = within(screen.getByRole("list", { name: "Coming up" }));
    expect(up.getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "Today 7pmSparring",
      "Sun 6pmRegional open",
    ]);
  });

  it("a habit that never happened: the third stat says without, not since", () => {
    renderDetail(
      empty({
        status: "No Read in 6 days.",
        third: { kind: "slipping", title: "Read", days: 6, never: true },
      }),
    );
    expect(screen.getByText("without Read").parentElement).toHaveTextContent("6 days");
    expect(screen.queryByText("since Read")).not.toBeInTheDocument();
  });

  it("shows the next item as the third stat", () => {
    renderDetail(
      empty({ third: { kind: "next", title: "Grading", item: item("Grading", SUNDAY) } }),
    );
    expect(screen.getByText("Grading").parentElement).toHaveTextContent("Sun 6pm");
  });

  it("an empty area shows Nothing planned and only the add row", () => {
    renderDetail(empty());
    expect(screen.getByText("Nothing planned.")).toBeInTheDocument();
    for (const h of ["Habits", "People", "Checklist"])
      expect(screen.queryByRole("heading", { name: h })).not.toBeInTheDocument();
    for (const b of ["Add a habit", "Add a person", "Add a checklist item"])
      expect(screen.getByRole("button", { name: b })).toBeInTheDocument();
    expect(screen.queryByText(/^Orbit:/)).not.toBeInTheDocument();
  });

  it("a habit row shows cadence, squares, planned day, and Done today for check-offs only", async () => {
    const user = userEvent.setup();
    renderDetail();
    const rows = within(screen.getByRole("list", { name: "Habits" })).getAllByRole("listitem");
    const [practice, stretch] = rows as [HTMLElement, HTMLElement];
    expect(practice).toHaveTextContent("Twice a week");
    expect(
      within(practice).getByRole("img", { name: "Met in 6 of the last 8 weeks" }),
    ).toBeInTheDocument();
    expect(practice).toHaveTextContent("Planned Sun");
    expect(within(practice).queryByRole("button", { name: "Done today" })).not.toBeInTheDocument();
    const done = within(stretch).getByRole("button", { name: "Done today" });
    expect(stretch).toHaveTextContent("Every day");
    expect(done).toHaveAttribute("aria-pressed", "true");
    await user.click(done);
    expect(actions.toggleCheckoffAction).toHaveBeenCalledWith({ habitId: id(2) });
    expect(done).toHaveAttribute("aria-pressed", "false");
  });

  it("a person row shows how often and when last seen", () => {
    renderDetail();
    const row = within(screen.getByRole("list", { name: "People" })).getByRole("listitem");
    expect(row).toHaveTextContent("Coach Lee");
    expect(row).toHaveTextContent("Every 7 days. Last seen 19 days ago.");
    expect(row).toHaveTextContent("Planned Sun");
  });

  it("a habit's menu edits, pauses and deletes", async () => {
    renderDetail();
    let user = await openMenu("Options for Practice");
    expect(screen.getAllByRole("menuitem").map((m) => m.textContent)).toEqual([
      "Edit",
      "Pause",
      "Delete",
    ]);
    await user.click(screen.getByRole("menuitem", { name: "Pause" }));
    expect(actions.updateHabitAction).toHaveBeenCalledWith({ id: id(1), active: false });

    user = await openMenu("Options for Practice");
    await user.click(screen.getByRole("menuitem", { name: "Edit" }));
    const dialog = screen.getByRole("dialog", { name: "Edit habit" });
    const title = within(dialog).getByLabelText("Title");
    await user.clear(title);
    await user.type(title, "Training");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(actions.updateHabitAction).toHaveBeenLastCalledWith({
      id: id(1),
      title: "Training",
      cadence: { kind: "per_week", times: 2 },
      counting: "events",
      keyword: null,
    });

    user = await openMenu("Options for Training");
    await user.click(screen.getByRole("menuitem", { name: "Delete" }));
    await user.click(screen.getByRole("button", { name: "Delete habit" }));
    expect(actions.deleteHabitAction).toHaveBeenCalledWith({ id: id(1) });
    await waitFor(() => expect(screen.queryByText("Twice a week")).not.toBeInTheDocument());
  });

  it("adds a habit with its cadence and counting", async () => {
    const user = userEvent.setup();
    renderDetail(empty());
    await user.click(screen.getByRole("button", { name: "Add a habit" }));
    const dialog = screen.getByRole("dialog", { name: "Add a habit" });
    await user.type(within(dialog).getByLabelText("Title"), "Run");
    await user.selectOptions(within(dialog).getByLabelText("How often"), "every_days");
    const days = within(dialog).getByLabelText("Days");
    await user.clear(days);
    await user.type(days, "3");
    await user.selectOptions(within(dialog).getByLabelText("Counts"), "both");
    await user.click(within(dialog).getByRole("button", { name: "Add" }));
    expect(actions.createHabitAction).toHaveBeenCalledWith({
      lifeAreaId: AREA_ID,
      title: "Run",
      cadence: { kind: "every_days", days: 3 },
      counting: "both",
      keyword: null,
    });
  });

  it("a person's menu edits and removes", async () => {
    renderDetail();
    let user = await openMenu("Options for Coach Lee");
    expect(screen.getAllByRole("menuitem").map((m) => m.textContent)).toEqual(["Edit", "Remove"]);
    await user.click(screen.getByRole("menuitem", { name: "Edit" }));
    const dialog = screen.getByRole("dialog", { name: "Edit person" });
    const every = within(dialog).getByLabelText("Every how many days");
    await user.clear(every);
    await user.type(every, "14");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(actions.updatePersonAction).toHaveBeenCalledWith({
      id: id(3),
      name: "Coach Lee",
      everyDays: 14,
      lastSeenOn: null,
    });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Options for Coach Lee" })).toHaveFocus(),
    );

    user = await openMenu("Options for Coach Lee");
    await user.click(screen.getByRole("menuitem", { name: "Remove" }));
    await user.click(screen.getByRole("button", { name: "Remove person" }));
    expect(actions.removePersonAction).toHaveBeenCalledWith({ id: id(3) });
  });

  it("checking an item saves it and strikes it through", async () => {
    const user = userEvent.setup();
    renderDetail();
    const box = screen.getByRole("checkbox", { name: "Pack gear" });
    await user.click(box);
    expect(actions.updateChecklistItemAction).toHaveBeenCalledWith({ id: id(4), done: true });
    expect(box).toBeChecked();
    expect(screen.getByText("Pack gear")).toHaveClass("line-through");
  });

  it("Move up and Move down save the new order", async () => {
    renderDetail();
    let user = await openMenu("Options for Book the bus");
    await user.click(screen.getByRole("menuitem", { name: "Move up" }));
    expect(actions.reorderChecklistAction).toHaveBeenCalledWith({
      areaId: AREA_ID,
      ids: [id(5), id(4), id(6)],
    });
    user = await openMenu("Options for Book the bus");
    await user.click(screen.getByRole("menuitem", { name: "Move down" }));
    expect(actions.reorderChecklistAction).toHaveBeenLastCalledWith({
      areaId: AREA_ID,
      ids: [id(4), id(5), id(6)],
    });
  });

  it("Clear done removes the done items", async () => {
    const user = userEvent.setup();
    renderDetail();
    await user.click(screen.getByRole("button", { name: "Clear done" }));
    expect(actions.clearDoneAction).toHaveBeenCalledWith({ areaId: AREA_ID });
    expect(screen.queryByText("Book the bus")).not.toBeInTheDocument();
    expect(screen.getByText("Pack gear")).toBeInTheDocument();
  });

  it("offers Track it and creates the habit on yes", async () => {
    const user = userEvent.setup();
    renderDetail();
    expect(
      screen.getByText("You've done Practice 5 of the last 6 weeks. Track it?"),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Track it" }));
    expect(actions.answerTrackAction).toHaveBeenCalledWith({
      key: `track:${AREA_ID}:practice`,
      accept: true,
      areaId: AREA_ID,
      title: "Practice",
      perWeek: 2,
    });
    expect(screen.queryByText(/Track it\?/)).not.toBeInTheDocument();
  });

  it("renames, recolors and archives the area", async () => {
    renderDetail();
    let user = await openMenu("Area options");
    await user.click(screen.getByRole("menuitem", { name: "Rename" }));
    let dialog = screen.getByRole("dialog", { name: "Rename" });
    const name = within(dialog).getByLabelText("Name");
    await user.clear(name);
    await user.type(name, "TKD");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(actions.updateAreaAction).toHaveBeenCalledWith({ id: AREA_ID, name: "TKD" });
    expect(screen.getByRole("heading", { level: 2, name: "TKD" })).toBeInTheDocument();

    user = await openMenu("Area options");
    await user.click(screen.getByRole("menuitem", { name: "Color" }));
    dialog = screen.getByRole("dialog", { name: "Color" });
    await user.click(within(dialog).getAllByRole("radio")[0]!);
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(actions.updateAreaAction).toHaveBeenLastCalledWith({
      id: AREA_ID,
      color: AREA_PALETTE[0],
    });

    user = await openMenu("Area options");
    await user.click(screen.getByRole("menuitem", { name: "Archive area" }));
    await user.click(screen.getByRole("button", { name: "Archive area" }));
    expect(actions.archiveAreaAction).toHaveBeenCalledWith({ id: AREA_ID });
    await waitFor(() => expect(push).toHaveBeenCalledWith("/areas"));
  });

  it("a failed save puts things back and shows the error toast", async () => {
    actions.toggleCheckoffAction.mockResolvedValueOnce({ ok: false });
    actions.updateChecklistItemAction.mockResolvedValueOnce({ ok: false });
    actions.answerTrackAction.mockResolvedValueOnce({ ok: false });
    const user = userEvent.setup();
    renderDetail();
    const done = screen.getByRole("button", { name: "Done today" });
    await user.click(done);
    await waitFor(() => expect(done).toHaveAttribute("aria-pressed", "true"));
    expect(notify).toHaveBeenCalledWith("Couldn't save");
    const box = screen.getByRole("checkbox", { name: "Pack gear" });
    await user.click(box);
    await waitFor(() => expect(box).not.toBeChecked());
    await user.click(screen.getByRole("button", { name: "Not now" }));
    expect(await screen.findByText(/Track it\?/)).toBeInTheDocument();
    expect(notify).toHaveBeenCalledTimes(3);
  });

  it("has no axe violations", async () => {
    const { container } = renderDetail();
    await noAxeViolations(container);
  });
});
