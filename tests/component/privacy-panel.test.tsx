import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

const saveAskOrbitAi = vi.fn(async (_: boolean) => ({ ok: true }));
vi.mock("@/app/(app)/settings/actions", () => ({
  confirmDeleteAccount: vi.fn(),
  saveAskOrbitAi: (on: boolean) => saveAskOrbitAi(on),
}));

import { PrivacyPanel } from "@/components/settings/privacy-panel";

const ON =
  'When you ask, Orbit sends your question, the last week of your chat with Orbit, and this week and the next two (event and task titles, times and areas, your routine, habits and hours per area) to Google Gemini. Titles go as you wrote them, so a name in a title like "Dinner with Sam" goes too. Notes, places, attendees and your People list are never sent. Your chat with Orbit is saved to your account until you clear it.';
const OFF = "Ask Orbit still answers the questions it knows, without AI.";
const gemini = { providerName: "Google Gemini", noTraining: false };

const aiSwitch = () => screen.getByRole("switch", { name: "Use AI for Ask Orbit" });

describe("PrivacyPanel: Use AI for Ask Orbit", () => {
  it("the AI switch says what is sent", () => {
    render(<PrivacyPanel ai={{ providerName: "OpenAI", noTraining: false }} askOrbitAi />);
    expect(screen.getByText(ON.replace("Google Gemini", "OpenAI"))).toBeInTheDocument();
  });

  it("on: says what is sent, without the training sentence unless the provider promises it", () => {
    render(<PrivacyPanel ai={gemini} askOrbitAi />);
    expect(screen.getByText("Use AI for Ask Orbit")).toBeInTheDocument();
    expect(screen.getByText(ON)).toBeInTheDocument();
    expect(aiSwitch()).toBeChecked();
    expect(aiSwitch()).toBeEnabled();
  });

  it("on with no training: adds the training sentence", () => {
    render(<PrivacyPanel ai={{ ...gemini, noTraining: true }} askOrbitAi />);
    expect(screen.getByText(`${ON} It isn't used to train models.`)).toBeInTheDocument();
  });

  it("off: Ask Orbit still answers without AI", () => {
    render(<PrivacyPanel ai={{ ...gemini, noTraining: true }} askOrbitAi={false} />);
    expect(screen.getByText(OFF)).toBeInTheDocument();
    expect(screen.queryByText(/train models/)).not.toBeInTheDocument();
    expect(aiSwitch()).not.toBeChecked();
  });

  it("not configured: says so and disables the switch, whatever the preference", () => {
    render(<PrivacyPanel ai={null} askOrbitAi />);
    expect(screen.getByText("AI isn't set up.")).toBeInTheDocument();
    expect(aiSwitch()).toBeDisabled();
    expect(aiSwitch()).not.toBeChecked();
  });

  it("toggling saves the choice and shows the new copy", async () => {
    saveAskOrbitAi.mockClear();
    render(<PrivacyPanel ai={gemini} askOrbitAi={false} />);
    await userEvent.click(aiSwitch());
    expect(saveAskOrbitAi).toHaveBeenCalledExactlyOnceWith(true);
    expect(aiSwitch()).toBeChecked();
    expect(screen.getByText(ON)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Saved"));
  });

  it("a failed save puts the switch back", async () => {
    saveAskOrbitAi.mockResolvedValueOnce({ ok: false });
    render(<PrivacyPanel ai={gemini} askOrbitAi />);
    await userEvent.click(aiSwitch());
    expect(saveAskOrbitAi).toHaveBeenLastCalledWith(false);
    await waitFor(() => expect(aiSwitch()).toBeChecked());
    expect(screen.getByText(ON)).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Couldn't save. Try again.");
  });

  it("a save that throws puts the switch back too: off on screen must mean off", async () => {
    saveAskOrbitAi.mockRejectedValueOnce(new Error("storage_failed"));
    render(<PrivacyPanel ai={gemini} askOrbitAi />);
    await userEvent.click(aiSwitch());
    expect(saveAskOrbitAi).toHaveBeenLastCalledWith(false);
    await waitFor(() => expect(aiSwitch()).toBeChecked());
    expect(screen.getByText(ON)).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Couldn't save. Try again.");
  });

  it("only the newest save sets the switch: a late failure doesn't undo a later success", async () => {
    let failFirst!: (v: { ok: boolean }) => void;
    saveAskOrbitAi
      .mockImplementationOnce(() => new Promise((resolve) => (failFirst = resolve)))
      .mockResolvedValueOnce({ ok: true });
    render(<PrivacyPanel ai={gemini} askOrbitAi={false} />);
    await userEvent.click(aiSwitch()); // on, pending
    await userEvent.click(aiSwitch()); // off, saved
    failFirst({ ok: false });
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Saved"));
    expect(aiSwitch()).not.toBeChecked();
    expect(screen.getByText(OFF)).toBeInTheDocument();
  });
});
