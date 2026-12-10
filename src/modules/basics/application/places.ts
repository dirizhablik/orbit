import type { CalendarDay } from "@/modules/events/domain/calendar";
import { requireActor, type Actor } from "@/modules/shared/application";
import { DomainError, PlaceIdSchema, type UserId } from "@/modules/shared/domain";
import { z } from "zod";
import { placeKey, type Place, type PlaceWalk } from "../domain";
import type { PlaceRepository } from "./ports";

type Deps = { places: PlaceRepository };

/** "Richards Hall, Room 210" -> "Richards Hall"; "Room 310, Richards Hall" -> "Richards Hall". */
function displayName(location: string, key: string): string {
  const segment = location.split(",").find((s) => placeKey(s) === key) ?? location;
  return segment.trim().slice(0, 200);
}

/** Remembers every place on the days' busy timed items. Idempotent; the first spelling wins. */
export async function notePlaces(
  userId: UserId,
  days: readonly CalendarDay[],
  deps: Deps,
): Promise<void> {
  const found = new Map<string, string>();
  for (const day of days) {
    for (const item of day.timed) {
      if (!item.busy || item.timing.kind !== "timed") continue;
      const key = placeKey(item.location);
      // The column holds 200 characters; a longer key is junk, and cutting it could merge two places.
      if (key !== null && key.length <= 200 && !found.has(key))
        found.set(key, displayName(item.location!, key));
    }
  }
  if (found.size === 0) return;
  const known = new Set((await deps.places.list(userId)).map((p) => p.key));
  const rows = [...found].filter(([key]) => !known.has(key)).map(([key, name]) => ({ key, name }));
  if (rows.length > 0) await deps.places.upsertSeen(userId, rows);
}

export async function getPlaces(
  actor: Actor | null,
  deps: Deps,
): Promise<{ places: Place[]; walks: PlaceWalk[] }> {
  const { userId } = requireActor(actor);
  const [places, walks] = await Promise.all([deps.places.list(userId), deps.places.walks(userId)]);
  return { places, walks };
}

const Name = z.string().trim().min(1).max(200);
const RenameInput = z.object({ id: PlaceIdSchema, name: Name });
// Spec §4: Home by its address or a name. A blank address is no address.
const HomeInput = z.object({
  name: Name,
  address: z
    .string()
    .trim()
    .max(200)
    .optional()
    .transform((s) => s || null),
});
const WalkInput = z.object({
  a: PlaceIdSchema,
  b: PlaceIdSchema,
  minutes: z.number().int().min(1).max(180),
});

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new DomainError("validation_failed", "Invalid place");
  return parsed.data;
}

/** Ownership is checked here, before any write: someone else's place looks like a missing one. */
async function requireOwned(userId: UserId, ids: string[], deps: Deps): Promise<void> {
  const mine = new Set((await deps.places.list(userId)).map((p) => p.id));
  if (ids.some((id) => !mine.has(id as never))) throw new DomainError("not_found", "No such place");
}

export async function renamePlace(actor: Actor | null, input: unknown, deps: Deps): Promise<void> {
  const { userId } = requireActor(actor);
  const { id, name } = parse(RenameInput, input);
  await requireOwned(userId, [id], deps);
  await deps.places.rename(userId, id, name);
}

export async function setHome(actor: Actor | null, input: unknown, deps: Deps): Promise<void> {
  const { userId } = requireActor(actor);
  await deps.places.setHome(userId, parse(HomeInput, input));
}

/** The student's own number: stored with source "you", which always wins over maps. */
export async function setWalkMinutes(
  actor: Actor | null,
  input: unknown,
  deps: Deps,
): Promise<void> {
  const { userId } = requireActor(actor);
  const { a, b, minutes } = parse(WalkInput, input);
  if (a === b) throw new DomainError("validation_failed", "A walk needs two places");
  await requireOwned(userId, [a, b], deps);
  await deps.places.setWalk(userId, a, b, minutes, "you");
}
