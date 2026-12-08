import type { CalendarItem } from "@/modules/events/domain";

export const NO_AREA_COLOR = "#8a8f99";

/**
 * A calendar's color made strong enough to tint a block: Google's calendar colors are pale
 * backgrounds (#9fe1e7), so keep the hue and set lightness 42%, saturation at least 60%.
 */
export function calendarInk(hex: string | null): string | null {
  const match = hex && /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!match) return null;
  const [r, g, b] = match.slice(1).map((part) => parseInt(part, 16) / 255) as [
    number,
    number,
    number,
  ];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  const lightness = (max + min) / 2;
  const hue =
    d === 0
      ? 0
      : 60 * (max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4);
  const saturation = d === 0 ? 0 : Math.max(0.6, d / (1 - Math.abs(2 * lightness - 1)));
  const l = 0.42;
  const c = (1 - Math.abs(2 * l - 1)) * saturation;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = l - c / 2;
  const [rr, gg, bb] =
    hue < 60
      ? [c, x, 0]
      : hue < 120
        ? [x, c, 0]
        : hue < 180
          ? [0, c, x]
          : hue < 240
            ? [0, x, c]
            : hue < 300
              ? [x, 0, c]
              : [c, 0, x];
  return `#${[rr, gg, bb]
    .map((v) =>
      Math.round((v + m) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

/** An item's color: its area's, else its calendar's as ink, else gray. */
export function itemColor(item: CalendarItem, areaColors: ReadonlyMap<string, string>): string {
  return (
    (item.lifeAreaId && areaColors.get(item.lifeAreaId)) ||
    calendarInk(item.sourceColor) ||
    NO_AREA_COLOR
  );
}
