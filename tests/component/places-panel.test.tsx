import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Place, PlaceWalk } from "@/modules/basics/domain";
import type { PlaceId } from "@/modules/shared/domain";

const ok = async (_: unknown) => ({ ok: true as const, savedAt: 1 });
const setWalkMinutesAction = vi.fn(ok);
const setHomeAction = vi.fn(ok);
const renamePlaceAction = vi.fn(ok);
vi.mock("@/app/(app)/settings/places-action", () => ({
  setWalkMinutesAction: (i: unknown) => setWalkMinutesAction(i),
  setHomeAction: (i: unknown) => setHomeAction(i),
  renamePlaceAction: (i: unknown) => renamePlaceAction(i),
}));

import { PlacesPanel } from "@/components/settings/places-panel";

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}` as PlaceId;
const place = (n: number, name: string, over: Partial<Place> = {}): Place => ({
  id: id(n),
  name,
  key: name.toLowerCase(),
  isHome: false,
  address: null,
  lat: null,
  lng: null,
  geocoded: false,
  source: "seen",
  ...over,
});
const places = [
  place(1, "Alpha"),
  place(2, "Beta"),
  place(3, "Gamma"),
  place(4, "Delta"),
  place(5, "Home", { isHome: true, address: "1 Main St", source: "you" }),
];
const pairs: Array<[PlaceId, PlaceId]> = [
  [id(1), id(2)],
  [id(2), id(3)],
];
const walks: PlaceWalk[] = [
  { a: id(2), b: id(3), minutes: 8, source: "maps" },
  { a: id(1), b: id(4), minutes: 6, source: "you" },
];

describe("PlacesPanel", () => {
  it("shows the lede, Home first, and each pair once with its source", () => {
    render(<PlacesPanel places={places} walks={walks} pairs={pairs} />);
    expect(
      screen.getByText(
        "Orbit adds the walk before anything that's somewhere else and tells you when to leave. Fix any time that's off.",
      ),
    ).toBeInTheDocument();
    expect(within(screen.getAllByRole("list")[0]!).getAllByRole("textbox")[0]).toHaveValue("Home");
    const walkRows = screen.getAllByTestId("walk-row");
    expect(walkRows).toHaveLength(3);
    const row = (t: string) => walkRows.find((r) => r.textContent?.includes(t))!;
    expect(within(row("Alpha to Beta")).getByText("estimate")).toBeInTheDocument();
    expect(within(row("Alpha to Beta")).getByLabelText("Alpha to Beta")).toHaveValue(15);
    expect(within(row("Beta to Gamma")).getByText("from maps")).toBeInTheDocument();
    expect(within(row("Alpha to Delta")).getByText("yours")).toBeInTheDocument();
  });

  it("saves edited minutes", async () => {
    render(<PlacesPanel places={places} walks={walks} pairs={pairs} />);
    const input = screen.getByLabelText("Alpha to Beta");
    fireEvent.change(input, { target: { value: "9" } });
    fireEvent.blur(input);
    await waitFor(() =>
      expect(setWalkMinutesAction).toHaveBeenCalledWith({ a: id(1), b: id(2), minutes: 9 }),
    );
  });

  it("does not save an untouched row on blur", () => {
    setWalkMinutesAction.mockClear();
    render(<PlacesPanel places={places} walks={walks} pairs={pairs} />);
    fireEvent.blur(screen.getByLabelText("Alpha to Beta"));
    expect(setWalkMinutesAction).not.toHaveBeenCalled();
  });

  it("sets Home from a name and an address", async () => {
    const user = userEvent.setup();
    render(<PlacesPanel places={[]} walks={[]} pairs={[]} />);
    await user.type(screen.getByLabelText("Home name"), "My flat");
    await user.type(screen.getByLabelText("Home address"), "2 High St");
    await user.click(screen.getByRole("button", { name: "Set Home" }));
    expect(setHomeAction).toHaveBeenCalledWith({ name: "My flat", address: "2 High St" });
  });

  it("sets Home from a name alone, with the address left empty", async () => {
    const user = userEvent.setup();
    render(<PlacesPanel places={[]} walks={[]} pairs={[]} />);
    await user.type(screen.getByLabelText("Home name"), "Dorm");
    await user.click(screen.getByRole("button", { name: "Set Home" }));
    expect(setHomeAction).toHaveBeenCalledWith({ name: "Dorm", address: "" });
    expect(await screen.findByRole("status")).toHaveTextContent("Saved");
  });

  it("puts a name or minutes back when their save fails", async () => {
    renamePlaceAction.mockResolvedValueOnce({ ok: false } as never);
    setWalkMinutesAction.mockResolvedValueOnce({ ok: false } as never);
    render(<PlacesPanel places={places} walks={walks} pairs={pairs} />);
    const name = screen.getByLabelText("Name of Alpha");
    fireEvent.change(name, { target: { value: "Alpha Hall" } });
    fireEvent.blur(name);
    await waitFor(() => expect(name).toHaveValue("Alpha"));
    expect(screen.getByRole("status")).toHaveTextContent("Check your entries and try again.");
    const minutes = screen.getByLabelText("Alpha to Beta");
    fireEvent.change(minutes, { target: { value: "9" } });
    fireEvent.blur(minutes);
    await waitFor(() => expect(minutes).toHaveValue(15));
  });

  it("credits the map service only when some minutes are from maps", () => {
    const credit = "Walking times © openrouteservice.org, map data © OpenStreetMap contributors";
    const { unmount } = render(<PlacesPanel places={places} walks={walks} pairs={pairs} />);
    expect(screen.getByText(credit)).toBeInTheDocument();
    unmount();
    render(<PlacesPanel places={places} walks={[]} pairs={pairs} />);
    expect(screen.queryByText(credit)).not.toBeInTheDocument();
  });
});
