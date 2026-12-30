import { z } from "zod";
import {
  END_AFTER_START,
  endsAfterStart,
  EventIdSchema,
  InstantSchema,
  LifeAreaIdSchema,
  LocalDateSchema,
  TaskIdSchema,
  type EventId,
  type Instant,
  type LifeAreaId,
  type LocalDate,
} from "@/modules/shared/domain";
import { EventTimingSchema, type EventTiming } from "./event";
import { RepeatRuleSchema, type RepeatRule } from "./recurrence";
import type { SeriesWrite } from "./series-edit";
import type { NewEvent } from "./stored-event";

export const TITLE_MAX = 500;
export const LOCATION_MAX = 500;
export const NOTES_MAX = 10_000;
export const LINK_MAX = 2048;

/** http(s) only: a link is rendered as an href, so a script scheme must never get in. */
export const MeetingLinkSchema = z
  .string()
  .trim()
  .max(LINK_MAX)
  .regex(/^https?:\/\/\S+$/i);

/** What an edit targets: a stored row (one-off or exception), or one date of a series. */
export type EventRef =
  | { kind: "event"; id: EventId }
  | { kind: "occurrence"; seriesId: EventId; originalStart: Instant | LocalDate };

export const EventRefSchema: z.ZodType<EventRef> = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("event"), id: EventIdSchema }).strict(),
  z
    .object({
      kind: z.literal("occurrence"),
      seriesId: EventIdSchema,
      originalStart: z.union([InstantSchema, LocalDateSchema]),
    })
    .strict(),
]);

/** The card's timing: no zone (the server attaches it). */
export type TimingInput =
  | { kind: "timed"; start: Instant; end: Instant }
  | { kind: "all_day"; startDate: LocalDate; endDate: LocalDate }; // end exclusive

const TimingInputSchema: z.ZodType<TimingInput> = z.discriminatedUnion("kind", [
  z
    .object({ kind: z.literal("timed"), start: InstantSchema, end: InstantSchema })
    .strict()
    .refine(endsAfterStart, END_AFTER_START),
  z
    .object({ kind: z.literal("all_day"), startDate: LocalDateSchema, endDate: LocalDateSchema })
    .strict()
    .refine((t) => t.startDate < t.endDate, {
      message: "All-day end date is exclusive and must be after the start date",
      path: ["endDate"],
    }),
]);

/** Trimmed text; empty or null (the card sends a cleared field as null) becomes null. */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((v) => v || null);
const LinkField = z
  .string()
  .trim()
  .nullable()
  .transform((v) => v || null)
  .pipe(MeetingLinkSchema.nullable());
const Title = z.string().trim().min(1).max(TITLE_MAX);

export interface EventPatch {
  title?: string;
  timing?: TimingInput;
  lifeAreaId?: LifeAreaId | null;
  /** Extra areas; sent only beside `lifeAreaId`, never containing it. Left out, an area edit clears them. */
  alsoLifeAreaIds?: readonly LifeAreaId[];
  location?: string | null;
  meetingLink?: string | null;
  notes?: string | null;
  busy?: boolean;
  /** A new repeat rule; null is "Does not repeat". */
  rule?: RepeatRule | null;
}

const atLeastOne = (o: object) => Object.values(o).some((v) => v !== undefined);

/** An event's extra areas as they may be stored: none without a main, never the main, no duplicates. */
export function extrasFor(main: LifeAreaId | null, extras: readonly LifeAreaId[]): LifeAreaId[] {
  return main === null ? [] : [...new Set(extras)].filter((id) => id !== main);
}

/** Extras come with the main beside them and already follow the rules of `extrasFor`. */
const extrasFit = (a: {
  lifeAreaId?: LifeAreaId | null;
  alsoLifeAreaIds?: readonly LifeAreaId[];
}) =>
  a.alsoLifeAreaIds === undefined ||
  (a.lifeAreaId !== undefined &&
    extrasFor(a.lifeAreaId, a.alsoLifeAreaIds).length === a.alsoLifeAreaIds.length);

/** At trust boundaries; a sanity cap, not a product limit. */
export const ExtraAreasSchema = z.array(LifeAreaIdSchema).max(50);

export const EventPatchSchema = z
  .object({
    title: Title,
    timing: TimingInputSchema,
    lifeAreaId: LifeAreaIdSchema.nullable(),
    alsoLifeAreaIds: ExtraAreasSchema,
    location: optionalText(LOCATION_MAX),
    meetingLink: LinkField,
    notes: optionalText(NOTES_MAX),
    busy: z.boolean(),
    rule: RepeatRuleSchema.nullable(),
  })
  .partial()
  .strict()
  .refine(atLeastOne, "Nothing to change")
  .refine(extrasFit, "Invalid extra areas") as unknown as z.ZodType<EventPatch>;

export const NewEventInputSchema = z
  .object({
    title: Title,
    timing: TimingInputSchema,
    lifeAreaId: LifeAreaIdSchema.nullable(),
    alsoLifeAreaIds: ExtraAreasSchema.optional(),
    /** The user picked the areas in the editor: Orbit learns the title. Other callers' areas don't teach. */
    areaPicked: z.literal(true).optional(),
    location: optionalText(LOCATION_MAX),
    meetingLink: LinkField,
    notes: optionalText(NOTES_MAX),
    busy: z.boolean(),
    rule: RepeatRuleSchema.optional(),
  })
  .strict()
  .refine(extrasFit, "Invalid extra areas");

/** Which dates of a repeating event an edit applies to; without one, "this". */
export const ScopeSchema = z.enum(["this", "following", "all"]);

export const UpdateInputSchema = z
  .object({ target: EventRefSchema, patch: EventPatchSchema, scope: ScopeSchema.optional() })
  .strict();
export const DeleteInputSchema = z
  .object({ target: EventRefSchema, scope: ScopeSchema.optional() })
  .strict();

export type UndoFields = Omit<EventPatch, "timing" | "rule"> & {
  timing?: EventTiming;
  areaGuess?: "confident" | "unsure" | "none" | null;
  areaSetByUser?: boolean;
  cancelled?: boolean;
};

/** A deleted one-off, as restore_event takes it: no owner (the server sets it), no rule. */
export type RestorableEvent = Omit<NewEvent, "rule" | "recurringEventId" | "originalStart"> & {
  createdAt: Instant;
};

/** What undoes an operation; made by the server, sent back as is. */
export type Undo =
  | { kind: "delete"; eventId: EventId }
  | { kind: "patch"; eventId: EventId; fields: UndoFields }
  | { kind: "restore"; event: RestorableEvent; importId: string | null }
  | { kind: "series"; writes: SeriesWrite[] };

// Stored values are replayed as they were: the stored shape only, no edit limits.
// Imported notes can exceed NOTES_MAX, and an imported location can be "".
const AreaGuessSchema = z.enum(["confident", "unsure", "none"]);
const StoredFieldsSchema = z.object({
  title: z.string().min(1).max(TITLE_MAX),
  timing: EventTimingSchema,
  lifeAreaId: LifeAreaIdSchema.nullable(),
  alsoLifeAreaIds: ExtraAreasSchema,
  areaGuess: AreaGuessSchema.nullable(),
  location: z.string().nullable(),
  meetingLink: MeetingLinkSchema.nullable(),
  notes: z.string().nullable(),
  busy: z.boolean(),
  areaSetByUser: z.boolean(),
  cancelled: z.boolean(),
});
const UndoFieldsSchema = StoredFieldsSchema.partial()
  .strict()
  .refine(atLeastOne, "Nothing to undo");
const SeriesKeysSchema = z.object({
  rule: RepeatRuleSchema.nullable(),
  recurringEventId: EventIdSchema.nullable(),
  originalStart: z.union([InstantSchema, LocalDateSchema]).nullable(),
});

const RestorableEventSchema = z
  .object({
    id: EventIdSchema,
    timing: EventTimingSchema,
    title: z.string().min(1).max(TITLE_MAX),
    notes: z.string().nullable(),
    location: z.string().nullable(),
    meetingLink: MeetingLinkSchema.nullable(),
    busy: z.boolean(),
    cancelled: z.boolean(),
    lifeAreaId: LifeAreaIdSchema.nullable(),
    alsoLifeAreaIds: ExtraAreasSchema,
    areaGuess: AreaGuessSchema.nullable(),
    areaSetByUser: z.boolean(),
    taskId: TaskIdSchema.nullable(),
    createdAt: InstantSchema,
  })
  .strict();

const SeriesWriteSchema = z.discriminatedUnion("op", [
  z
    .object({
      op: z.literal("insert"),
      row: RestorableEventSchema.extend(SeriesKeysSchema.shape)
        .extend({ createdAt: InstantSchema.optional() })
        .strict(),
      importIds: z.array(z.string()).optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal("update"),
      id: EventIdSchema,
      fields: StoredFieldsSchema.extend(SeriesKeysSchema.shape).partial().strict(),
    })
    .strict(),
  z.object({ op: z.literal("delete"), id: EventIdSchema }).strict(),
]);

export const UndoSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("delete"), eventId: EventIdSchema }).strict(),
  z.object({ kind: z.literal("patch"), eventId: EventIdSchema, fields: UndoFieldsSchema }).strict(),
  z
    .object({
      kind: z.literal("restore"),
      event: RestorableEventSchema,
      importId: z.string().nullable(),
    })
    .strict(),
  z.object({ kind: z.literal("series"), writes: z.array(SeriesWriteSchema) }).strict(),
]) as unknown as z.ZodType<Undo>;
