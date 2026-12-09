import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { RepeatDialog } from "@/components/editor/repeat-dialog";
import type { RepeatRule } from "@/modules/events/domain";
import type { LocalDate } from "@/modules/shared/domain";

const TUE = "2026-12-08" as LocalDate;
const LAST_TUE = "2026-12-29" as LocalDate;

function setup(rule: RepeatRule | null, start: LocalDate = TUE) {
  const onDone = vi.fn();
  const onCancel = vi.fn();
  render(
    <RepeatDialog
      open
      start={start}
      rule={rule}
      weekStart="MO"
      onDone={onDone}
      onCancel={onCancel}
    />,
  );
  return { onDone, onCancel, user: userEvent.setup() };
}

const every = () => screen.getByLabelText("Repeat every");
const unit = () => screen.getByLabelText("Unit");
const day = (name: string) => screen.getByRole("button", { name });
const done = () => screen.getByRole("button", { name: "Done" });
const pressed = () =>
  ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"].filter(
    (name) => day(name).getAttribute("aria-pressed") === "true",
  );

describe("RepeatDialog", () => {
  it("opens with the current rule", () => {
    setup({
      freq: "weekly",
      interval: 2,
      days: ["MO", "WE"],
      weekStart: "MO",
      end: { kind: "never" },
    });
    expect(screen.getByRole("dialog", { name: "Custom recurrence" })).toBeVisible();
    expect(every()).toHaveValue(2);
    expect(unit()).toHaveDisplayValue("weeks");
    expect(pressed()).toEqual(["Monday", "Wednesday"]);
    expect(screen.getByRole("radio", { name: "Never" })).toBeChecked();
  });

  it("opens with no rule as weekly on the start's weekday", () => {
    setup(null);
    expect(every()).toHaveValue(1);
    expect(unit()).toHaveDisplayValue("week");
    expect(pressed()).toEqual(["Tuesday"]);
    // The toggles read M T W T F S S, Monday first.
    expect(screen.getByRole("group", { name: "Repeat on" }).textContent).toBe("MTWTFSS");
  });

  it("focus starts on the Repeat every number", () => {
    setup(null);
    expect(every()).toHaveFocus();
  });

  it("the unit label is plural above 1", () => {
    setup(null);
    fireEvent.change(every(), { target: { value: "3" } });
    expect(unit()).toHaveDisplayValue("weeks");
    expect(Array.from(unit().querySelectorAll("option")).map((o) => o.textContent)).toEqual([
      "days",
      "weeks",
      "months",
      "years",
    ]);
    fireEvent.change(every(), { target: { value: "1" } });
    expect(Array.from(unit().querySelectorAll("option")).map((o) => o.textContent)).toEqual([
      "day",
      "week",
      "month",
      "year",
    ]);
  });

  it("Repeat on shows only for weeks, the monthly select only for months", async () => {
    const { user } = setup(null);
    await user.selectOptions(unit(), "day");
    expect(screen.queryByRole("group", { name: "Repeat on" })).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Monthly on" })).toBeNull();
    await user.selectOptions(unit(), "month");
    expect(screen.queryByRole("group", { name: "Repeat on" })).toBeNull();
    expect(
      Array.from(
        screen.getByRole("combobox", { name: "Monthly on" }).querySelectorAll("option"),
      ).map((o) => o.textContent),
    ).toEqual(["Monthly on day 8", "Monthly on the second Tuesday"]);
  });

  it("the end date and count are enabled only while their radio is chosen", async () => {
    const { user } = setup(null);
    expect(screen.getByLabelText("End date")).toBeDisabled();
    expect(screen.getByLabelText("Occurrences")).toBeDisabled();
    await user.click(screen.getByRole("radio", { name: "On" }));
    expect(screen.getByLabelText("End date")).toBeEnabled();
    expect(screen.getByLabelText("Occurrences")).toBeDisabled();
    await user.click(screen.getByRole("radio", { name: "After" }));
    expect(screen.getByLabelText("End date")).toBeDisabled();
    expect(screen.getByLabelText("Occurrences")).toBeEnabled();
  });

  it("Ends On starts at the rule's first date until a date is picked", async () => {
    const { user } = setup(null);
    expect(screen.getByLabelText("End date")).toHaveValue("2026-12-08");
    // A Tuesday made Mon/Wed starts Wednesday.
    await user.click(day("Tuesday"));
    await user.click(day("Monday"));
    await user.click(day("Wednesday"));
    await user.click(screen.getByRole("radio", { name: "On" }));
    expect(screen.getByLabelText("End date")).toHaveValue("2026-12-09");
    expect(screen.queryByText("Must end on or after the start.")).toBeNull();
    expect(done()).toBeEnabled();
    // A cleared field is an error, not the default again.
    fireEvent.change(screen.getByLabelText("End date"), { target: { value: "" } });
    expect(screen.getByText("Must end on or after the start.")).toBeInTheDocument();
  });

  it("Done returns monthly on the last Tuesday after 5 occurrences, in the schema's key order", async () => {
    const { onDone, user } = setup(null, LAST_TUE);
    await user.selectOptions(unit(), "month");
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Monthly on" }),
      "Monthly on the last Tuesday",
    );
    await user.click(screen.getByRole("radio", { name: "After" }));
    fireEvent.change(screen.getByLabelText("Occurrences"), { target: { value: "5" } });
    await user.click(done());
    expect(onDone).toHaveBeenCalledTimes(1);
    const rule = onDone.mock.calls[0]![0];
    expect(rule).toEqual({
      freq: "monthly",
      interval: 1,
      on: { kind: "weekday", nth: -1, day: "TU" },
      end: { kind: "count", count: 5 },
    });
    expect(Object.keys(rule)).toEqual(["freq", "interval", "on", "end"]);
  });

  it("Done returns an end On a date as a LocalDate until; a weekly rule has its days and week start", async () => {
    const { onDone, user } = setup(null);
    await user.click(day("Thursday"));
    await user.click(screen.getByRole("radio", { name: "On" }));
    fireEvent.change(screen.getByLabelText("End date"), { target: { value: "2027-01-31" } });
    await user.click(done());
    const rule = onDone.mock.calls[0]![0];
    expect(rule).toEqual({
      freq: "weekly",
      interval: 1,
      days: ["TU", "TH"],
      weekStart: "MO",
      end: { kind: "until", until: "2027-01-31" },
    });
    expect(Object.keys(rule)).toEqual(["freq", "interval", "days", "weekStart", "end"]);
  });

  it("Done unchanged returns the same rule", async () => {
    const rule: RepeatRule = {
      freq: "weekly",
      interval: 2,
      days: ["MO", "WE"],
      weekStart: "SU",
      end: { kind: "until", until: "2027-03-01" as LocalDate },
    };
    const { onDone, user } = setup(rule);
    await user.click(done());
    expect(onDone).toHaveBeenCalledWith(rule);
  });

  describe("invalid input disables Done and says why", () => {
    const expectError = (message: string, input: HTMLElement) => {
      const error = screen.getByText(message);
      expect(input).toHaveAttribute("aria-describedby", error.id);
      expect(done()).toBeDisabled();
    };

    it("no day picked", async () => {
      const { onDone, user } = setup(null);
      await user.click(day("Tuesday"));
      expectError("Pick at least one day.", screen.getByRole("group", { name: "Repeat on" }));
      await user.click(done());
      expect(onDone).not.toHaveBeenCalled();
    });

    it("interval 0 or blank", () => {
      setup(null);
      fireEvent.change(every(), { target: { value: "0" } });
      expectError("Enter a number from 1 to 999.", every());
      expect(every()).toHaveAttribute("aria-invalid", "true");
      fireEvent.change(every(), { target: { value: "" } });
      expectError("Enter a number from 1 to 999.", every());
      fireEvent.change(every(), { target: { value: "1000" } });
      expectError("Enter a number from 1 to 999.", every());
      fireEvent.change(every(), { target: { value: "4" } });
      expect(screen.queryByText("Enter a number from 1 to 999.")).toBeNull();
      expect(done()).toBeEnabled();
    });

    it("count 0", async () => {
      const { user } = setup(null);
      await user.click(screen.getByRole("radio", { name: "After" }));
      fireEvent.change(screen.getByLabelText("Occurrences"), { target: { value: "0" } });
      expectError("Enter a number from 1 to 5000.", screen.getByLabelText("Occurrences"));
    });

    it("an end before the start", async () => {
      const { user } = setup(null);
      await user.click(screen.getByRole("radio", { name: "On" }));
      fireEvent.change(screen.getByLabelText("End date"), { target: { value: "2026-12-07" } });
      expectError("Must end on or after the start.", screen.getByLabelText("End date"));
      fireEvent.change(screen.getByLabelText("End date"), { target: { value: "2026-12-08" } });
      expect(done()).toBeEnabled();
    });

    it("an end before the rule's real first date (a Tuesday made Mon/Wed starts Wednesday)", async () => {
      const { user } = setup(null);
      await user.click(day("Tuesday"));
      await user.click(day("Monday"));
      await user.click(day("Wednesday"));
      await user.click(screen.getByRole("radio", { name: "On" }));
      fireEvent.change(screen.getByLabelText("End date"), { target: { value: "2026-12-08" } });
      expectError("Must end on or after the start.", screen.getByLabelText("End date"));
      fireEvent.change(screen.getByLabelText("End date"), { target: { value: "2026-12-09" } });
      expect(done()).toBeEnabled();
    });

    it("an errored field that is switched off no longer blocks Done", async () => {
      const { user } = setup(null);
      await user.click(screen.getByRole("radio", { name: "After" }));
      fireEvent.change(screen.getByLabelText("Occurrences"), { target: { value: "0" } });
      await user.click(screen.getByRole("radio", { name: "Never" }));
      expect(screen.queryByText("Enter a number from 1 to 5000.")).toBeNull();
      expect(done()).toBeEnabled();
    });
  });

  it("Cancel and Escape change nothing", async () => {
    const { onDone, onCancel, user } = setup(null);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    await user.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(onDone).not.toHaveBeenCalled();
  });

  it("is closed while not open", () => {
    render(
      <RepeatDialog
        open={false}
        start={TUE}
        rule={null}
        weekStart="MO"
        onDone={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
