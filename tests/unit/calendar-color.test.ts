import { describe, expect, it } from "vitest";
import { calendarInk, itemColor, NO_AREA_COLOR } from "@/components/calendar/color";
import type { CalendarItem } from "@/modules/events/domain";
import type { LifeAreaId } from "@/modules/shared/domain";

describe("calendarInk", () => {
  it("keeps a pale Google calendar color's hue at 42% lightness and 60% saturation", () => {
    // #9fe1e7 is hsl(185, 60%, 76%); as ink it is hsl(185, 60%, 42%).
    expect(calendarInk("#9fe1e7")).toBe("#2ba1ab");
  });

  it("leaves a gray a gray", () => {
    expect(calendarInk("#c2c2c2")).toBe("#6b6b6b");
  });

  it("gives null for no color or one that isn't #rrggbb", () => {
    expect(calendarInk(null)).toBeNull();
    expect(calendarInk("teal")).toBeNull();
  });
});

describe("itemColor", () => {
  const school = "11111111-1111-4111-8111-111111111111" as LifeAreaId;
  const areaColors = new Map([[school, "#3563d9"]]);
  const item = (lifeAreaId: LifeAreaId | null, sourceColor: string | null) =>
    ({ lifeAreaId, sourceColor }) as CalendarItem;

  it("is the area's color when the item has an area", () => {
    expect(itemColor(item(school, "#9fe1e7"), areaColors)).toBe("#3563d9");
  });

  it("is the calendar's color as ink when it has no area", () => {
    expect(itemColor(item(null, "#9fe1e7"), areaColors)).toBe("#2ba1ab");
  });

  it("is gray with neither", () => {
    expect(itemColor(item(null, null), areaColors)).toBe(NO_AREA_COLOR);
  });
});
