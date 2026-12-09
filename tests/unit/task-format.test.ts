import { describe, expect, it } from "vitest";
import { dayLabel, dueText, lengthText, whenText } from "@/components/tasks/format";
import type { LocalDate } from "@/modules/shared/domain";
import { instant, zone } from "./fixtures";

const NY = zone("America/New_York");
const TOKYO = zone("Asia/Tokyo");
const NOW = instant("2026-12-07T15:00:00Z"); // Mon Dec 7, 10:00am New York; Tue 0:00 Tokyo

describe("task copy", () => {
  it("lengths read 45 min, 1h, 1h 30m", () => {
    expect([45, 60, 90, 480].map(lengthText)).toEqual(["45 min", "1h", "1h 30m", "8h"]);
  });

  it("days read Today, Tomorrow, a weekday within 6 days, else the date", () => {
    const at = (iso: string) => dayLabel(instant(iso), NOW, NY);
    expect(at("2026-12-08T04:30:00Z")).toBe("Today"); // 11:30pm Mon in New York
    expect(at("2026-12-08T14:00:00Z")).toBe("Tomorrow");
    expect(at("2026-12-13T14:00:00Z")).toBe("Sun");
    expect(at("2026-12-17T14:00:00Z")).toBe("Thu Dec 17");
    expect(at("2027-01-01T14:00:00Z")).toBe("Fri Jan 1"); // across the year end
  });

  it("days count in the viewer's zone, not the server's", () => {
    expect(dayLabel(instant("2026-12-08T01:00:00Z"), NOW, TOKYO)).toBe("Today");
  });

  it("times show their minutes in 12h, and 24h stays as it is", () => {
    const at = instant("2026-12-10T14:00:00Z");
    expect(whenText(at, NOW, NY, "12h")).toBe("Thu 9:00am");
    expect(whenText(instant("2026-12-10T14:30:00Z"), NOW, NY, "12h")).toBe("Thu 9:30am");
    expect(whenText(at, NOW, NY, "24h")).toBe("Thu 09:00");
  });

  it("due reads Due <day>, Overdue once the day has passed, nothing without one", () => {
    const on = (date: string) => ({
      due: { kind: "date" as const, date: date as LocalDate, timeZone: NY },
    });
    expect(dueText(on("2026-12-11"), NOW, NY)).toBe("Due Fri");
    expect(dueText(on("2026-12-07"), NOW, NY)).toBe("Due Today");
    expect(dueText(on("2026-12-06"), NOW, NY)).toBe("Overdue");
    expect(
      dueText({ due: { kind: "instant", at: instant("2026-12-07T14:59:00Z") } }, NOW, NY),
    ).toBe("Overdue");
    expect(dueText({ due: null }, NOW, NY)).toBeNull();
  });
});
