import { z } from "zod";
import { requireActor, type Actor } from "@/modules/shared/application";
import {
  ChecklistItemIdSchema,
  DomainError,
  LifeAreaIdSchema,
  type Instant,
  type UserId,
} from "@/modules/shared/domain";
import { ChecklistTextSchema, type ChecklistItem } from "../domain";
import type { ChecklistRepository, LifeAreaRepository } from "./life-area-repository";

type Deps = { checklist: ChecklistRepository };

const Id = z.object({ id: ChecklistItemIdSchema });
const AreaInput = z.object({ areaId: LifeAreaIdSchema });
const CreateInput = z.object({ lifeAreaId: LifeAreaIdSchema, text: ChecklistTextSchema });
const UpdateInput = Id.extend({
  text: ChecklistTextSchema.optional(),
  done: z.boolean().optional(),
});
const ReorderInput = AreaInput.extend({ ids: z.array(ChecklistItemIdSchema) });

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new DomainError("validation_failed", "Invalid checklist item");
  return parsed.data;
}

async function requireItem(userId: UserId, id: ChecklistItem["id"], deps: Deps) {
  const item = (await deps.checklist.list(userId)).find((i) => i.id === id);
  if (!item) throw new DomainError("not_found", "Checklist item not found");
  return item;
}

async function requireArea(userId: UserId, areaId: string, areas: LifeAreaRepository) {
  const area = (await areas.list(userId)).find((a) => a.id === areaId);
  if (!area) throw new DomainError("not_found", "Area not found");
  return area;
}

export async function addChecklistItem(
  actor: Actor | null,
  input: unknown,
  deps: Deps & { areas: LifeAreaRepository },
  now: Instant,
): Promise<ChecklistItem> {
  const { userId } = requireActor(actor);
  const { lifeAreaId, text } = parse(CreateInput, input);
  const area = await requireArea(userId, lifeAreaId, deps.areas);
  if (area.archivedAt !== null) throw new DomainError("not_found", "Area not found");
  const mine = (await deps.checklist.list(userId)).filter((i) => i.lifeAreaId === lifeAreaId);
  const sortOrder = mine.reduce((max, i) => Math.max(max, i.sortOrder + 1), 0);
  return deps.checklist.insert(userId, { lifeAreaId, text, done: false, sortOrder }, now);
}

export async function updateChecklistItem(
  actor: Actor | null,
  input: unknown,
  deps: Deps,
): Promise<void> {
  const { userId } = requireActor(actor);
  const { id, ...fields } = parse(UpdateInput, input);
  await requireItem(userId, id, deps);
  await deps.checklist.update(userId, id, fields);
}

export async function removeChecklistItem(
  actor: Actor | null,
  input: unknown,
  deps: Deps,
): Promise<void> {
  const { userId } = requireActor(actor);
  const { id } = parse(Id, input);
  await requireItem(userId, id, deps);
  await deps.checklist.remove(userId, id);
}

export async function clearDone(
  actor: Actor | null,
  input: unknown,
  deps: Deps & { areas: LifeAreaRepository },
): Promise<void> {
  const { userId } = requireActor(actor);
  const { areaId } = parse(AreaInput, input);
  await requireArea(userId, areaId, deps.areas);
  await deps.checklist.removeDone(userId, areaId);
}

export async function reorderChecklist(
  actor: Actor | null,
  input: unknown,
  deps: Deps & { areas: LifeAreaRepository },
): Promise<void> {
  const { userId } = requireActor(actor);
  const { areaId, ids } = parse(ReorderInput, input);
  await requireArea(userId, areaId, deps.areas);
  const have = (await deps.checklist.list(userId))
    .filter((i) => i.lifeAreaId === areaId)
    .map((i) => i.id);
  if (
    ids.length !== have.length ||
    new Set(ids).size !== ids.length ||
    !ids.every((i) => have.includes(i))
  ) {
    throw new DomainError("validation_failed", "Ids must be exactly the area's items");
  }
  await deps.checklist.reorder(userId, areaId, ids);
}
