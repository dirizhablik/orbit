import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_ROUTINE } from "@/modules/basics/domain";

const saveRoutineAction = vi.fn(async (_: unknown) => ({ ok: true as const, savedAt: 1 }));
const answerRoutineSuggestionAction = vi.fn(async (_: unknown) => ({
  ok: true as const,
  savedAt: 1,
}));
vi.mock("@/app/(app)/settings/routine-action", () => ({
  saveRoutineAction: (input: unknown) => saveRoutineAction(input),
  answerRoutineSuggestionAction: (input: unknown) => answerRoutineSuggestionAction(input),
}));

import { RoutineForm } from "@/components/settings/routine-form";

describe("RoutineForm", () => {
  it("shows the lede, groups, rows and hints", () => {
    render(<RoutineForm routine={DEFAULT_ROUTINE} />);
    expect(
      screen.getByText(
        "Orbit plans meals, walks and sleep around your calendar from these. Change anything and the rest of the week re-plans.",
      ),
    ).toBeInTheDocument();
    for (const t of ["Meals", "Sleep and energy"]) expect(screen.getByText(t)).toBeInTheDocument();
    for (const hint of [
      "Orbit tells you when a plan would push a meal out.",
      "Orbit keeps the hour before free to wind down.",
      "Orbit won't plan breakfast earlier.",
      "Orbit won't plan studying or calls later than this.",
    ]) {
      expect(screen.getByText(hint)).toBeInTheDocument();
    }
    for (const label of [
      "Breakfast",
      "Lunch",
      "Dinner",
      "In bed by",
      "Up at",
      "No heavy work after",
    ]) {
      expect(screen.getByLabelText(label)).toHaveAttribute("step", "900");
    }
    expect(screen.getByRole("switch", { name: "Protect meals" })).toBeChecked();
    expect(screen.getByLabelText("Lunch")).toHaveValue("12:30");
    expect(screen.getByLabelText("In bed by")).toHaveValue("00:00");
  });

  it("saves on change with the new minute", async () => {
    render(<RoutineForm routine={DEFAULT_ROUTINE} />);
    fireEvent.change(screen.getByLabelText("Lunch"), { target: { value: "13:00" } });
    await waitFor(() =>
      expect(saveRoutineAction).toHaveBeenLastCalledWith({
        ...DEFAULT_ROUTINE,
        meals: { ...DEFAULT_ROUTINE.meals, lunch: 780 },
      }),
    );
  });

  it("saves the Protect meals switch", async () => {
    saveRoutineAction.mockClear();
    render(<RoutineForm routine={DEFAULT_ROUTINE} />);
    await userEvent.click(screen.getByRole("switch", { name: "Protect meals" }));
    await waitFor(() =>
      expect(saveRoutineAction).toHaveBeenCalledWith({ ...DEFAULT_ROUTINE, protectMeals: false }),
    );
  });

  it("puts a field back to its saved value when the save fails", async () => {
    saveRoutineAction.mockResolvedValueOnce({ ok: false } as never);
    render(<RoutineForm routine={DEFAULT_ROUTINE} />);
    fireEvent.change(screen.getByLabelText("Lunch"), { target: { value: "13:00" } });
    expect(await screen.findByText("Check your entries and try again.")).toBeInTheDocument();
    expect(screen.getByLabelText("Lunch")).toHaveValue("12:30");
    // The next change starts from what was saved, not the failed value.
    fireEvent.change(screen.getByLabelText("Dinner"), { target: { value: "19:00" } });
    await waitFor(() =>
      expect(saveRoutineAction).toHaveBeenLastCalledWith({
        ...DEFAULT_ROUTINE,
        meals: { ...DEFAULT_ROUTINE.meals, dinner: 1140 },
      }),
    );
  });

  describe("Orbit noticed", () => {
    const suggestions = [{ id: "routine:lunch:810", meal: "lunch" as const, minute: 810 }];

    it("Make it usual updates the field and answers accepted", async () => {
      render(<RoutineForm routine={DEFAULT_ROUTINE} suggestions={suggestions} />);
      expect(screen.getByRole("heading", { name: "Orbit noticed" })).toBeInTheDocument();
      expect(
        screen.getByText("You eat lunch around 1:30pm. Make that your usual?"),
      ).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Make it usual" }));
      expect(answerRoutineSuggestionAction).toHaveBeenLastCalledWith({
        meal: "lunch",
        minute: 810,
        accept: true,
      });
      await waitFor(() => expect(screen.getByLabelText("Lunch")).toHaveValue("13:30"));
      expect(screen.queryByRole("heading", { name: "Orbit noticed" })).toBeNull();
    });

    it("Not now answers dismissed and leaves the time", async () => {
      render(<RoutineForm routine={DEFAULT_ROUTINE} suggestions={suggestions} />);
      await userEvent.click(screen.getByRole("button", { name: "Not now" }));
      expect(answerRoutineSuggestionAction).toHaveBeenLastCalledWith({
        meal: "lunch",
        minute: 810,
        accept: false,
      });
      await waitFor(() =>
        expect(screen.queryByRole("heading", { name: "Orbit noticed" })).toBeNull(),
      );
      expect(screen.getByLabelText("Lunch")).toHaveValue("12:30");
    });

    it("shows no heading without suggestions", () => {
      render(<RoutineForm routine={DEFAULT_ROUTINE} />);
      expect(screen.queryByText("Orbit noticed")).toBeNull();
    });
  });
});
