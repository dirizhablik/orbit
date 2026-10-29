import { z } from "zod";
import {
  ColorTokenSchema,
  CommitmentIdSchema,
  LifeAreaIdSchema,
  LocalDateSchema,
  NotesSchema,
  OwnedEntityFields,
  TitleSchema,
} from "@/modules/shared/domain";

/** An ongoing obligation within a life area: a course, club, job, or project. */
export const CommitmentKindSchema = z.enum(["course", "club", "job", "project", "other"]);
export type CommitmentKind = z.infer<typeof CommitmentKindSchema>;

export const CommitmentStatusSchema = z.enum(["active", "paused", "completed", "archived"]);
export type CommitmentStatus = z.infer<typeof CommitmentStatusSchema>;

export const CommitmentSchema = z
  .object({
    id: CommitmentIdSchema,
    ...OwnedEntityFields,
    lifeAreaId: LifeAreaIdSchema,
    name: TitleSchema,
    kind: CommitmentKindSchema,
    status: CommitmentStatusSchema,
    color: ColorTokenSchema.nullable(),
    description: NotesSchema.nullable(),
    /** Optional active period, e.g. a semester. Both ends inclusive. */
    startsOn: LocalDateSchema.nullable(),
    endsOn: LocalDateSchema.nullable(),
  })
  .refine((c) => c.startsOn === null || c.endsOn === null || c.startsOn <= c.endsOn, {
    message: "Commitment cannot end before it starts",
    path: ["endsOn"],
  });
export type Commitment = z.infer<typeof CommitmentSchema>;
