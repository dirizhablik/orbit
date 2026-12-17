import { z } from "zod";
import { requireActor, requireOwned, type Actor } from "@/modules/shared/application";
import {
  DomainError,
  LifeAreaIdSchema,
  TitleSchema,
  type Instant,
  type LifeAreaId,
} from "@/modules/shared/domain";
import { AREA_PALETTE, type LifeArea } from "../domain";
import type { LifeAreaRepository } from "./life-area-repository";

export async function listLifeAreas(
  actor: Actor | null,
  deps: { areas: LifeAreaRepository },
): Promise<LifeArea[]> {
  const { userId } = requireActor(actor);
  const areas = await deps.areas.list(userId);
  return [...areas].sort((a, b) => a.sortOrder - b.sortOrder);
}

type Deps = { areas: LifeAreaRepository };

const Id = z.object({ id: LifeAreaIdSchema });
const Color = z.string().refine((c) => AREA_PALETTE.includes(c));
const CreateInput = z.object({ name: TitleSchema, color: Color });
const UpdateInput = Id.extend({
  name: TitleSchema.optional(),
  color: Color.optional(),
  counts: z.boolean().optional(),
});

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new DomainError("validation_failed", "Invalid area");
  return parsed.data;
}

/** Ownership is checked here, before any write: someone else's area looks like a missing one. */
async function requireOwnedArea(actor: Actor | null, id: LifeAreaId, deps: Deps) {
  const { userId } = requireActor(actor);
  const area = (await deps.areas.list(userId)).find((a) => a.id === id) ?? null;
  return { userId, area: requireOwned(actor, area) };
}

export async function createLifeArea(
  actor: Actor | null,
  input: unknown,
  deps: Deps,
  now: Instant,
): Promise<LifeArea> {
  const { userId } = requireActor(actor);
  const { name, color } = parse(CreateInput, input);
  const existing = await deps.areas.list(userId);
  const sortOrder = existing.reduce((max, a) => Math.max(max, a.sortOrder), -1) + 1;
  return deps.areas.insert(userId, { name, color, kind: "custom", weight: 5, sortOrder }, now);
}

export async function updateLifeArea(
  actor: Actor | null,
  input: unknown,
  deps: Deps,
): Promise<void> {
  const { id, ...fields } = parse(UpdateInput, input);
  const { userId } = await requireOwnedArea(actor, id, deps);
  await deps.areas.update(userId, id, fields);
}

export async function archiveLifeArea(
  actor: Actor | null,
  input: unknown,
  deps: Deps,
  now: Instant,
): Promise<void> {
  const { id } = parse(Id, input);
  const { userId, area } = await requireOwnedArea(actor, id, deps);
  if (area.archivedAt !== null) return; // already archived: keep the first time
  await deps.areas.archive(userId, id, now);
}
