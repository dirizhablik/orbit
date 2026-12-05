import type { LifeArea, LifeAreaKind } from "@/modules/life-areas/domain";
import type { LifeAreaId } from "@/modules/shared/domain";
import type { CalendarSource, Provider } from "./calendar-connection";

/**
 * Title keywords that hint at an area kind, checked in order (spec §5.4).
 * Academics is the prototype's AREA_WORDS (docs/design/prototype.html), which matches plurals.
 */
export const KEYWORD_KINDS: ReadonlyArray<readonly [RegExp, LifeAreaKind]> = [
  [/\b(gym|lift|run|workout)/i, "fitness"],
  [
    /study|exam|final|homework|\bhw\b|problem set|pset|lecture|class|quiz|\blab\b|midterm|seminar/i,
    "academics",
  ],
  [/\b(club|practice|rehears|dance|taekwondo|tkd|team)/i, "clubs"],
  [/\b(interview|career fair|recruit|application)/i, "career"],
  [/\b(dinner|lunch|party|hang ?out|birthday)/i, "relationships"],
];

/**
 * The area a synced item shows under, computed when read: the calendar's
 * default area, else the first keyword whose kind the user has an area for,
 * else none. Archived areas never match.
 */
export function resolveAreaId(
  title: string,
  source: Pick<CalendarSource, "defaultLifeAreaId">,
  areas: readonly LifeArea[],
): LifeAreaId | null {
  const active = areas.filter((area) => area.archivedAt === null);
  if (active.some((area) => area.id === source.defaultLifeAreaId)) return source.defaultLifeAreaId;
  return keywordAreaId(title, active);
}

/** The default area pre-filled for a newly connected calendar. */
export function suggestDefaultAreaId(
  calendarName: string,
  provider: Provider,
  areas: readonly LifeArea[],
): LifeAreaId | null {
  const active = areas.filter((area) => area.archivedAt === null);
  return provider === "canvas"
    ? firstAreaOfKind("academics", active)
    : keywordAreaId(calendarName, active);
}

function keywordAreaId(text: string, areas: readonly LifeArea[]): LifeAreaId | null {
  for (const [pattern, kind] of KEYWORD_KINDS) {
    const id = pattern.test(text) ? firstAreaOfKind(kind, areas) : null;
    if (id !== null) return id;
  }
  return null;
}

function firstAreaOfKind(kind: LifeAreaKind, areas: readonly LifeArea[]): LifeAreaId | null {
  const ofKind = areas.filter((area) => area.kind === kind);
  return ofKind.sort((a, b) => a.sortOrder - b.sortOrder)[0]?.id ?? null;
}
