import type { LocalDate } from "@/modules/shared/domain";
import {
  DAY_NAMES,
  MONTH_NAMES,
  ORDINALS,
  WEEKDAYS,
  type RepeatRule,
  type Weekday,
} from "./recurrence";

export type PresetId =
  | "none"
  | "daily"
  | "weekly"
  | "monthly-nth"
  | "monthly-last"
  | "monthly-day"
  | "yearly"
  | "weekdays";
export interface RepeatPreset {
  id: PresetId;
  label: string;
  rule: RepeatRule | null;
}

export const weekStartOf = (weekStartsOn: "monday" | "sunday"): Weekday =>
  weekStartsOn === "monday" ? "MO" : "SU";

/** Google's repeat list for an event starting on `start`, without "Custom…" (the card adds it). */
export function repeatPresets(start: LocalDate, weekStart: Weekday): RepeatPreset[] {
  const [y = 1970, m = 1, day = 1] = start.split("-").map(Number);
  const dow = WEEKDAYS[(new Date(Date.UTC(y, m - 1, day)).getUTCDay() + 6) % 7]!;
  const monthEnd = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const nth = Math.ceil(day / 7);
  const end = { kind: "never" } as const;
  const weekday = (n: 1 | 2 | 3 | 4 | -1): RepeatRule => ({
    freq: "monthly",
    interval: 1,
    on: { kind: "weekday", nth: n, day: dow },
    end,
  });

  const presets: RepeatPreset[] = [
    { id: "none", label: "Does not repeat", rule: null },
    { id: "daily", label: "Daily", rule: { freq: "daily", interval: 1, end } },
    {
      id: "weekly",
      label: `Weekly on ${DAY_NAMES[dow]}`,
      rule: { freq: "weekly", interval: 1, days: [dow], weekStart, end },
    },
  ];
  if (nth === 1 || nth === 2 || nth === 3 || nth === 4)
    presets.push({
      id: "monthly-nth",
      label: `Monthly on the ${ORDINALS[nth]} ${DAY_NAMES[dow]}`,
      rule: weekday(nth),
    });
  if (day + 7 > monthEnd)
    presets.push({
      id: "monthly-last",
      label: `Monthly on the last ${DAY_NAMES[dow]}`,
      rule: weekday(-1),
    });
  presets.push(
    {
      id: "monthly-day",
      label: `Monthly on day ${day}`,
      rule: { freq: "monthly", interval: 1, on: { kind: "day" }, end },
    },
    {
      id: "yearly",
      label: `Annually on ${MONTH_NAMES[m - 1]} ${day}`,
      rule: { freq: "yearly", interval: 1, end },
    },
    {
      id: "weekdays",
      label: "Every weekday (Monday to Friday)",
      rule: { freq: "weekly", interval: 1, days: ["MO", "TU", "WE", "TH", "FR"], weekStart, end },
    },
  );
  return presets;
}

/** Which preset a rule is, or "custom". Week start doesn't matter at interval 1. */
export function presetOf(rule: RepeatRule | null, start: LocalDate): PresetId | "custom" {
  if (!rule) return "none";
  const weekStart = rule.freq === "weekly" ? rule.weekStart : "MO";
  const same = JSON.stringify(rule);
  return (
    repeatPresets(start, weekStart).find((p) => p.rule && JSON.stringify(p.rule) === same)?.id ??
    "custom"
  );
}
