import { z } from "zod";
import { UserIdSchema } from "./ids";
import { InstantSchema } from "./time";

/**
 * Every user-owned record carries an explicit `ownerId`. Authorization is
 * always evaluated against it; see src/modules/shared/application/authorization.ts.
 */
export const OwnedEntityFields = {
  ownerId: UserIdSchema,
  createdAt: InstantSchema,
  updatedAt: InstantSchema,
} as const;

export const OwnedEntitySchema = z.object(OwnedEntityFields);
export type OwnedEntity = z.infer<typeof OwnedEntitySchema>;

/** Hex color used to tint life areas and commitments in the UI. */
export const ColorTokenSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/);

export const TitleSchema = z.string().trim().min(1).max(200);
export const NotesSchema = z.string().max(10_000);

/** 1 = lowest, 5 = highest. Shared scale for tasks, goals, and area weights. */
export const PrioritySchema = z.number().int().min(1).max(5);
export type Priority = z.infer<typeof PrioritySchema>;
