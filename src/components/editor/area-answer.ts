import type { LifeArea } from "@/modules/life-areas/domain";
import type { LifeAreaId } from "@/modules/shared/domain";

/** The active areas among `ids`, named and joined ("School, Friends and Health"): only those can be an answer. */
export function answerNames(areas: readonly LifeArea[], ids: readonly (LifeAreaId | null)[]) {
  const names = ids
    .map((id) => areas.find((a) => a.id === id && a.archivedAt === null)?.name)
    .filter((name) => name !== undefined);
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** The toast after a "Which area?" answer names; ✕ (no names) gets none. */
export const sortedText = (title: string, names: string) => `Sorted: ${title} → ${names}`;
