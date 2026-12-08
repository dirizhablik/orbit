import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { WindowNotes } from "@/components/calendar/window-notes";
import { LocalDateSchema } from "@/modules/shared/domain";

const date = (value: string) => LocalDateSchema.parse(value);

describe("WindowNotes", () => {
  it("the note past the window reads that events haven't been brought in yet", () => {
    render(<WindowNotes notes={{ before: null, after: date("2026-06-07") }} currentYear={2026} />);
    expect(
      screen.getByText("Google Calendar events past Jun 7 haven't been brought in yet."),
    ).toBeInTheDocument();
  });

  it("the note before the window says they weren't brought in", () => {
    render(<WindowNotes notes={{ before: date("2026-06-07"), after: null }} currentYear={2026} />);
    expect(
      screen.getByText("Google Calendar events before Jun 7 weren't brought in."),
    ).toBeInTheDocument();
  });
});
