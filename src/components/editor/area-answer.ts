import type { LifeArea } from "@/modules/life-areas/domain";
import type { LifeAreaId } from "@/modules/shared/domain";

/** The active areas among `ids`, named and joined ("School and Gym"): only those can be an answer. */
export function answerNames(areas: readonly LifeArea[], ids: readonly (LifeAreaId | null)[]) {
  return ids
    .map((id) => areas.find((a) => a.id === id && a.archivedAt === null)?.name)
    .filter(Boolean)
    .join(" and ");
}

/** The toast after a "Which area?" answer names; ✕ (no names) gets none. */
export const sortedText = (title: string, names: string) => `Sorted: ${title} → ${names}`;
