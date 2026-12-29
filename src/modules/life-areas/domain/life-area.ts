import { z } from "zod";
import {
  ColorTokenSchema,
  InstantSchema,
  LifeAreaIdSchema,
  NotesSchema,
  OwnedEntityFields,
  TitleSchema,
} from "@/modules/shared/domain";

/**
 * A broad area of life the user cares about. Areas are user-defined; the
 * defaults below are offered during onboarding, never imposed. `kind` is a
 * hint for icons and suggestions, not a constraint on what an area contains.
 */
export const LifeAreaKindSchema = z.enum([
  "academics",
  "career",
  "fitness",
  "relationships",
  "clubs",
  "hobbies",
  "projects",
  "wellbeing",
  "custom",
]);
export type LifeAreaKind = z.infer<typeof LifeAreaKindSchema>;

export const LifeAreaSchema = z.object({
  id: LifeAreaIdSchema,
  ...OwnedEntityFields,
  name: TitleSchema,
  kind: LifeAreaKindSchema,
  color: ColorTokenSchema,
  description: NotesSchema.nullable(),
  /** Relative importance 0–10 used to balance planning; 0 means "track only". */
  weight: z.number().int().min(0).max(10),
  /** Off: its events still show and keep their time, but don't fill the day or Me. */
  counts: z.boolean(),
  sortOrder: z.number().int().min(0),
  archivedAt: InstantSchema.nullable(),
});
export type LifeArea = z.infer<typeof LifeAreaSchema>;

/** A suggested area: the user-editable fields of a LifeArea, typed from its schema. */
export type LifeAreaTemplate = Readonly<
  Pick<LifeArea, "name" | "color" | "weight"> & { kind: Exclude<LifeAreaKind, "custom"> }
>;

/** Suggested starting areas, in display order (a template's sort order is its index). */
export const DEFAULT_LIFE_AREAS: readonly LifeAreaTemplate[] = [
  { kind: "academics", name: "School", color: "#3563d9", weight: 7 },
  { kind: "career", name: "Career", color: "#9a7412", weight: 6 },
  { kind: "fitness", name: "Gym", color: "#2e9e6a", weight: 5 },
  { kind: "relationships", name: "Friends", color: "#0e8fa0", weight: 6 },
  { kind: "clubs", name: "Clubs", color: "#c2459a", weight: 4 },
  { kind: "hobbies", name: "Hobbies", color: "#7a63d6", weight: 4 },
  { kind: "wellbeing", name: "Rest", color: "#8a8f99", weight: 7 },
];

/** The colors an area can take: those of the default templates, in order. */
export const AREA_PALETTE: readonly string[] = DEFAULT_LIFE_AREAS.map((a) => a.color);
