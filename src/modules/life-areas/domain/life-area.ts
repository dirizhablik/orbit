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
  sortOrder: z.number().int().min(0),
  archivedAt: InstantSchema.nullable(),
});
export type LifeArea = z.infer<typeof LifeAreaSchema>;

/** A suggested area: the user-editable fields of a LifeArea, typed from its schema. */
export type LifeAreaTemplate = Readonly<
  Pick<LifeArea, "name" | "color" | "weight"> & { kind: Exclude<LifeAreaKind, "custom"> }
>;

/** Suggested starting areas. Neutral wording: Orbit must not assume every user is a student. */
export const DEFAULT_LIFE_AREAS: readonly LifeAreaTemplate[] = [
  { kind: "academics", name: "Learning", color: "#4f46e5", weight: 6 },
  { kind: "career", name: "Career", color: "#0284c7", weight: 6 },
  { kind: "fitness", name: "Fitness", color: "#16a34a", weight: 5 },
  { kind: "relationships", name: "Relationships", color: "#e11d48", weight: 6 },
  { kind: "clubs", name: "Clubs & community", color: "#d97706", weight: 4 },
  { kind: "hobbies", name: "Hobbies", color: "#9333ea", weight: 4 },
  { kind: "projects", name: "Personal projects", color: "#0d9488", weight: 4 },
  { kind: "wellbeing", name: "Well-being & rest", color: "#64748b", weight: 7 },
];
