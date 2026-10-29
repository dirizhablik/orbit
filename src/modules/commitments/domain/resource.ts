import { z } from "zod";
import {
  CommitmentIdSchema,
  NotesSchema,
  OwnedEntityFields,
  ResourceIdSchema,
  TitleSchema,
} from "@/modules/shared/domain";

/**
 * A syllabus, document, link, or note attached to a commitment. File bytes
 * live in private object storage; this record holds only metadata and a
 * storage key, never a public URL.
 */
export const ResourceSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("url"),
    id: ResourceIdSchema,
    ...OwnedEntityFields,
    commitmentId: CommitmentIdSchema.nullable(),
    title: TitleSchema,
    url: z.url({ protocol: /^https?$/ }),
  }),
  z.object({
    kind: z.literal("note"),
    id: ResourceIdSchema,
    ...OwnedEntityFields,
    commitmentId: CommitmentIdSchema.nullable(),
    title: TitleSchema,
    body: NotesSchema,
  }),
  z.object({
    kind: z.literal("file"),
    id: ResourceIdSchema,
    ...OwnedEntityFields,
    commitmentId: CommitmentIdSchema.nullable(),
    title: TitleSchema,
    storageKey: z.string().min(1).max(500),
    mimeType: z.string().min(1).max(200),
    sizeBytes: z.number().int().min(0),
  }),
]);
export type Resource = z.infer<typeof ResourceSchema>;
