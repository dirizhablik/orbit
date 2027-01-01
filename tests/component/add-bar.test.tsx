process.env.TZ = "Asia/Tokyo"; // the laptop's zone differs from the profile's
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AddPlan } from "@/modules/tasks/application/add-from-bar";
import type { Instant, TimeZoneId } from "@/modules/shared/domain";
import type { LifeArea } from "@/modules/life-areas/domain";

type Answer = { ok: true; savedAt: number } & AddPlan;

const editor = vi.hoisted(() => ({
  taskOp: vi.fn(),
  notify: vi.fn(),
  propose: vi.fn(),
  previewAdd: vi.fn(),
}));
vi.mock("@/components/editor/editor-provider", () => ({ useEditor: () => editor }));
const ask = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock("@/components/ask/ask-sheet", () => ({ useAsk: () => ask }));

import { AddBar } from "@/components/layout/add-bar";

const GYM = {
  id: "a-gym",
  name: "Gym",
  kind: "fitness",
  color: "#2e9e6a",
  archivedAt: null,
} as unknown as LifeArea;
const props = {
  zone: "America/New_York" as TimeZoneId,
  areas: [GYM],
  timeFormat: "12h",
} as const;
// Wednesday Dec 9, 10am in New York.
const NOW = "2026-12-09T15:00:00Z";
const SUN_10AM = "2026-12-13T15:00:00Z" as Instant;
const SUN_11AM = "2026-12-13T16:00:00Z" as Instant;

const slot = (overlaps: { title: string }[] = [], start = SUN_10AM, end = SUN_11AM): Answer => ({
  ok: true,
  savedAt: 0,
  kind: "slot",
  start,
  end,
  overlaps,
});
const answer = (kind: "inbox" | "full" | "past" | "midnight"): Answer => ({
  ok: true,
  savedAt: 0,
  kind,
});

/** A promise the test settles by hand. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => (resolve = res));
  return { promise, resolve };
}

const box = () => screen.getByLabelText("Add something or ask Orbit");
const strip = () => document.getElementById(box().getAttribute("aria-describedby") ?? "")!;
const toastOf = (call = 0) =>
  editor.taskOp.mock.calls[call]?.[3] as (r: { title: string; start: Instant | null }) => string;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
  editor.taskOp.mockReset();
  editor.notify.mockReset();
  editor.propose.mockReset();
  editor.previewAdd.mockReset().mockResolvedValue(answer("inbox"));
});
afterEach(() => vi.useRealTimers());

describe("AddBar's preview strip", () => {
  it("shows nothing for one character; reads the chips at once, the placement once it answers", async () => {
    const sent = deferred<Answer>();
    editor.previewAdd.mockReturnValueOnce(sent.promise);
    render(<AddBar {...props} />);
    await userEvent.type(box(), "g");
    expect(strip()).toBeEmptyDOMElement();
    await userEvent.type(box(), "ym sunday 10am 1h");
    for (const chip of ["Gym", "Sun", "10am to 11am", "1h"])
      expect(strip()).toHaveTextContent(chip);
    expect(strip()).not.toHaveTextContent("Enter");
    await waitFor(() => expect(editor.previewAdd).toHaveBeenCalledTimes(1));
    expect(editor.previewAdd).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Gym", day: "2026-12-13", minute: 600, minutes: 60 }),
    );
    await act(async () => sent.resolve(slot()));
    expect(strip()).toHaveTextContent("Enter to schedule");
  });

  it.each([
    ["gym sunday 10am", slot([{ title: "Lab" }]), "Overlaps Lab. Enter schedules it anyway"],
    ["gym sunday 10am", answer("past"), "That time has passed. Enter puts it in your Inbox."],
    ["gym sunday", answer("full"), "No free 1h that day. Enter puts it in your Inbox."],
    [
      "gym sunday 11:30pm",
      answer("midnight"),
      "That runs past midnight. Enter puts it in your Inbox.",
    ],
  ])("%s with a %s answer reads its text", async (text, plan, expected) => {
    editor.previewAdd.mockResolvedValueOnce(plan);
    render(<AddBar {...props} />);
    await userEvent.type(box(), text);
    expect(await screen.findByText(expected)).toBeInTheDocument();
  });

  it("a day without a time shows the server's slot as first free time", async () => {
    editor.previewAdd.mockResolvedValueOnce(
      slot([], "2026-12-13T14:00:00Z" as Instant, "2026-12-13T15:00:00Z" as Instant),
    );
    render(<AddBar {...props} />);
    await userEvent.type(box(), "gym sunday");
    expect(await screen.findByText("First free time. Enter to schedule")).toBeInTheDocument();
    expect(strip()).toHaveTextContent("9am to 10am");
  });

  it("text without a day goes to the Inbox without asking the server", async () => {
    render(<AddBar {...props} />);
    await userEvent.type(box(), "call mom");
    expect(strip()).toHaveTextContent("Goes to your Inbox. Add a day or a time to schedule it.");
    expect(strip()).toHaveTextContent("30 min");
    await new Promise((r) => setTimeout(r, 300));
    expect(editor.previewAdd).not.toHaveBeenCalled();
  });

  it("a due shows its chip and the Inbox text", async () => {
    render(<AddBar {...props} />);
    await userEvent.type(box(), "essay due friday");
    expect(strip()).toHaveTextContent("Due Fri");
    expect(strip()).toHaveTextContent("Goes to your Inbox. Add a day or a time to schedule it.");
  });

  it("a question says Enter asks Orbit; Enter opens Ask Orbit with it and adds nothing", async () => {
    ask.open.mockReset();
    render(<AddBar {...props} />);
    await userEvent.type(box(), "what should I do sunday");
    expect(strip()).toHaveTextContent(/^Enter asks Orbit$/);
    await userEvent.type(box(), "{Enter}");
    expect(ask.open).toHaveBeenCalledWith("what should I do sunday");
    expect(box()).toHaveValue("");
    expect(editor.taskOp).not.toHaveBeenCalled();
    expect(editor.previewAdd).not.toHaveBeenCalled();
  });

  it("publishes a slot as the proposal, and clears it on Escape", async () => {
    editor.previewAdd.mockResolvedValueOnce(slot([{ title: "Lab" }]));
    render(<AddBar {...props} />);
    await userEvent.type(box(), "gym sunday 10am 1h");
    await waitFor(() =>
      expect(editor.propose).toHaveBeenLastCalledWith({
        date: "2026-12-13",
        start: 600,
        end: 660,
        title: "Gym",
        lifeAreaId: "a-gym",
        overlaps: true,
        movedFrom: null,
      }),
    );
    await userEvent.keyboard("{Escape}");
    expect(editor.propose).toHaveBeenLastCalledWith(null);
    expect(strip()).toBeEmptyDOMElement();
  });
});

describe("AddBar's Enter", () => {
  it("on a slot sends its start, clears the input and strip, and toasts where it went", async () => {
    editor.previewAdd.mockResolvedValueOnce(slot());
    render(<AddBar {...props} />);
    await userEvent.type(box(), "gym sunday 10am 1h");
    await screen.findByText("Enter to schedule");
    await userEvent.type(box(), "{Enter}");
    expect(editor.taskOp).toHaveBeenCalledWith(
      "addFromBar",
      { text: "gym sunday 10am 1h", start: SUN_10AM },
      null,
      expect.any(Function),
    );
    expect(box()).toHaveValue("");
    expect(strip()).toBeEmptyDOMElement();
    expect(editor.propose).toHaveBeenLastCalledWith(null);
    expect(toastOf()({ title: "Gym", start: SUN_10AM })).toBe("Scheduled: Gym, Sun 10am");
  });

  it("on an Inbox outcome sends no start; the toast says Added to Inbox", async () => {
    render(<AddBar {...props} />);
    await userEvent.type(box(), "essay due friday{Enter}");
    expect(editor.taskOp).toHaveBeenCalledWith(
      "addFromBar",
      { text: "essay due friday" },
      null,
      expect.any(Function),
    );
    expect(toastOf()({ title: "Essay", start: null })).toBe("Added to Inbox: Essay");
  });

  it("empty or blank text sends nothing", async () => {
    render(<AddBar {...props} />);
    await userEvent.type(box(), "{Enter}");
    await userEvent.type(box(), "   {Enter}");
    expect(editor.taskOp).not.toHaveBeenCalled();
  });

  it("never shows an answer that arrives after a newer one, and never sends its start", async () => {
    const sunday = deferred<Answer>();
    const monday = deferred<Answer>();
    editor.previewAdd.mockReturnValueOnce(sunday.promise).mockReturnValueOnce(monday.promise);
    render(<AddBar {...props} />);
    await userEvent.type(box(), "gym sunday 10am");
    await waitFor(() => expect(editor.previewAdd).toHaveBeenCalledTimes(1));
    await userEvent.clear(box());
    await userEvent.type(box(), "gym monday 10am");
    await waitFor(() => expect(editor.previewAdd).toHaveBeenCalledTimes(2));
    const MON_10AM = "2026-12-14T15:00:00Z" as Instant;
    await act(async () => monday.resolve(slot([], MON_10AM, "2026-12-14T16:00:00Z" as Instant)));
    await act(async () => sunday.resolve(slot([{ title: "Lab" }])));
    expect(strip()).toHaveTextContent("Enter to schedule");
    expect(strip()).not.toHaveTextContent("Overlaps");
    await userEvent.type(box(), "{Enter}");
    expect(editor.taskOp).toHaveBeenCalledWith(
      "addFromBar",
      { text: "gym monday 10am", start: MON_10AM },
      null,
      expect.any(Function),
    );
  });

  it("while the latest text's answer is pending sends no start", async () => {
    editor.previewAdd.mockResolvedValueOnce(slot());
    render(<AddBar {...props} />);
    await userEvent.type(box(), "gym sunday 10am");
    await screen.findByText("Enter to schedule");
    await userEvent.clear(box());
    await userEvent.type(box(), "gym monday 10am{Enter}");
    expect(editor.taskOp).toHaveBeenCalledWith(
      "addFromBar",
      { text: "gym monday 10am" },
      null,
      expect.any(Function),
    );
  });

  it("the same text typed again after an add sends no start until it is placed again", async () => {
    editor.previewAdd.mockResolvedValueOnce(slot());
    render(<AddBar {...props} />);
    await userEvent.type(box(), "gym sunday");
    await screen.findByText("First free time. Enter to schedule");
    await userEvent.type(box(), "{Enter}");
    await userEvent.type(box(), "gym sunday{Enter}");
    expect(editor.taskOp).toHaveBeenLastCalledWith(
      "addFromBar",
      { text: "gym sunday" },
      null,
      expect.any(Function),
    );
  });
});

describe("AddBar", () => {
  it("reads days in the profile's zone, not the browser's", async () => {
    vi.setSystemTime(new Date("2026-12-10T03:00:00Z")); // Dec 9, 10pm in New York; Dec 10 in Tokyo
    render(<AddBar {...props} />);
    await userEvent.type(box(), "gym dec 10 9am");
    expect(strip()).toHaveTextContent("Tomorrow");
    await userEvent.clear(box());
    await userEvent.type(box(), "gym tomorrow");
    await waitFor(() =>
      expect(editor.previewAdd).toHaveBeenLastCalledWith(
        expect.objectContaining({ day: "2026-12-10" }),
      ),
    );
  });

  it("the strip is a polite live region the input points at; it hides on blur", async () => {
    render(<AddBar {...props} />);
    await userEvent.type(box(), "call mom");
    expect(strip()).toHaveAttribute("aria-live", "polite");
    expect(strip()).not.toBeEmptyDOMElement();
    await userEvent.tab();
    expect(strip()).toBeEmptyDOMElement();
    expect(editor.propose).toHaveBeenLastCalledWith(null);
  });

  it("/ focuses the input", async () => {
    render(<AddBar {...props} />);
    await userEvent.keyboard("/");
    expect(box()).toHaveFocus();
  });
});
