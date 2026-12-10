import { z } from "zod";
import { addDays } from "@/modules/events/domain";
import { requireActor, type Actor } from "@/modules/shared/application";
import { DomainError, LocalDateSchema, type LocalDate } from "@/modules/shared/domain";
import { DEFAULT_ROUTINE, type BasicOverride, type BasicsContext } from "../domain";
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
  return { routine: routine ?? DEFAULT_ROUTINE, places, walks, overrides };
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
type Row = Pick<BasicOverride, "skipped" | "movedMinute">;

/** Stores `next(previous)` (null removes the row) and returns the undo. */
async function change(
  actor: Actor | null,
  key: { date: LocalDate; meal: BasicOverride["meal"] },
  next: (previous: BasicOverride | null) => Row | null,
  deps: Deps,
): Promise<{ undo: MealUndo }> {
  const { userId } = requireActor(actor);
  const { date, meal } = key;
  const rows = await deps.basics.overrides.list(userId, { from: date, to: addDays(date, 1) });
  const previous = rows.find((o) => o.meal === meal) ?? null;
  const row = next(previous);
  // A row that is neither skipped nor moved says nothing, so it is never stored.
  if (row === null || (!row.skipped && row.movedMinute === null)) {
    await deps.basics.overrides.clear(userId, date, meal);
  } else await deps.basics.overrides.set(userId, { date, meal, ...row });
  return { undo: { date, meal, previous } };
}

export async function skipMeal(actor: Actor | null, input: unknown, deps: Deps) {
  requireActor(actor);
  const key = parse(Key, input);
  return change(actor, key, (p) => ({ skipped: true, movedMinute: p?.movedMinute ?? null }), deps);
}

/** "Ate it" only clears a skip; it stores no time. */
export async function eatMeal(actor: Actor | null, input: unknown, deps: Deps) {
  requireActor(actor);
  return change(actor, parse(Key, input), () => null, deps);
}

export async function moveMeal(actor: Actor | null, input: unknown, deps: Deps) {
  requireActor(actor);
  const { minute, ...key } = parse(MoveInput, input);
  return change(actor, key, (p) => ({ skipped: p?.skipped ?? false, movedMinute: minute }), deps);
}

/** Back to Orbit's time: clears the moved minute and leaves a skip alone. */
export async function resetMeal(actor: Actor | null, input: unknown, deps: Deps) {
  requireActor(actor);
  return change(
    actor,
    parse(Key, input),
    (p) => (p?.skipped ? { skipped: true, movedMinute: null } : null),
    deps,
  );
}

export async function undoMeal(actor: Actor | null, input: unknown, deps: Deps): Promise<void> {
  const { userId } = requireActor(actor);
  const { date, meal, previous } = parse(UndoSchema, input);
  if (previous === null) await deps.basics.overrides.clear(userId, date, meal);
  else await deps.basics.overrides.set(userId, previous);
}
