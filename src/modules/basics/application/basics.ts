import { z } from "zod";
import { addDays } from "@/modules/events/domain";
import { requireActor, type Actor } from "@/modules/shared/application";
import { DomainError, LocalDateSchema, type LocalDate } from "@/modules/shared/domain";
import {
  DEFAULT_ROUTINE,
  overrideAfter,
  type BasicOverride,
  type BasicsContext,
  type MealChange,
} from "../domain";
import type { BasicsRepository, PlaceRepository } from "./ports";

export type BasicsDeps = { basics: BasicsRepository; places: PlaceRepository };

/** Routine, places, walks and the overrides on `[from, to)`: what `planBasics` needs. */
export async function getBasicsContext(
  actor: Actor | null,
  range: { from: LocalDate; to: LocalDate },
  deps: BasicsDeps,
): Promise<BasicsContext> {
  const { userId } = requireActor(actor);
  const [routine, places, walks, overrides] = await Promise.all([
    deps.basics.routine.get(userId),
    deps.places.list(userId),
    deps.places.walks(userId),
    deps.basics.overrides.list(userId, range),
  ]);
  // Sleep overrides load in Task 6 (sleep_overrides table); none until then.
  return { routine: routine ?? DEFAULT_ROUTINE, places, walks, overrides, sleepOverrides: [] };
}

const Meal = z.enum(["breakfast", "lunch", "dinner"]);
const Key = z.object({ date: LocalDateSchema, meal: Meal }).strict();
const MoveInput = z
  .object({ date: LocalDateSchema, meal: Meal, minute: z.number().int().min(0).max(1439) })
  .strict();
const OverrideSchema = z
  .object({
    date: LocalDateSchema,
    meal: Meal,
    skipped: z.boolean(),
    movedMinute: z.number().int().min(0).max(1439).nullable(),
  })
  .strict()
  // The table refuses a row that changes nothing.
  .refine((o) => o.skipped || o.movedMinute !== null);
const UndoSchema = z
  .object({ date: LocalDateSchema, meal: Meal, previous: OverrideSchema.nullable() })
  .strict()
  .refine((u) => u.previous === null || (u.previous.date === u.date && u.previous.meal === u.meal));

/** Restores `previous`, or the absence of a row when it is null. */
export type MealUndo = {
  date: LocalDate;
  meal: BasicOverride["meal"];
  previous: BasicOverride | null;
};

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new DomainError("validation_failed", "Invalid meal change");
  return parsed.data;
}

type Deps = Pick<BasicsDeps, "basics">;

/** Stores the override after `change` (none removes the row) and returns the undo. */
async function change(
  actor: Actor | null,
  key: { date: LocalDate; meal: BasicOverride["meal"] },
  meal: MealChange,
  deps: Deps,
): Promise<{ undo: MealUndo }> {
  const { userId } = requireActor(actor);
  const { date, meal: name } = key;
  const rows = await deps.basics.overrides.list(userId, { from: date, to: addDays(date, 1) });
  const previous = rows.find((o) => o.meal === name) ?? null;
  const row = overrideAfter(previous, meal);
  if (row === null) await deps.basics.overrides.clear(userId, date, name);
  else await deps.basics.overrides.set(userId, { date, meal: name, ...row });
  return { undo: { date, meal: name, previous } };
}

export async function skipMeal(actor: Actor | null, input: unknown, deps: Deps) {
  requireActor(actor);
  return change(actor, parse(Key, input), { action: "skip" }, deps);
}

/** "Ate it" only clears a skip and stores no time; a moved time stays. */
export async function eatMeal(actor: Actor | null, input: unknown, deps: Deps) {
  requireActor(actor);
  return change(actor, parse(Key, input), { action: "eat" }, deps);
}

export async function moveMeal(actor: Actor | null, input: unknown, deps: Deps) {
  requireActor(actor);
  const { minute, ...key } = parse(MoveInput, input);
  return change(actor, key, { action: "move", minute }, deps);
}

/** Back to Orbit's time: clears the moved minute and leaves a skip alone. */
export async function resetMeal(actor: Actor | null, input: unknown, deps: Deps) {
  requireActor(actor);
  return change(actor, parse(Key, input), { action: "reset" }, deps);
}

export async function undoMeal(actor: Actor | null, input: unknown, deps: Deps): Promise<void> {
  const { userId } = requireActor(actor);
  const { date, meal, previous } = parse(UndoSchema, input);
  if (previous === null) await deps.basics.overrides.clear(userId, date, meal);
  else await deps.basics.overrides.set(userId, previous);
}
