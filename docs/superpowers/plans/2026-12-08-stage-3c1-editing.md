# Stage 3c-1: Editing Events Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** From Today, Week or Month, the developer can open any event and edit every field, create an
event by clicking empty time, delete an event (or one date of a repeating one), and undo the last
change. Changes save together when the card or panel closes. Nothing is written to Google or Canvas.

**Architecture:**
- **Domain:** `events/domain/edit.ts` holds the edit vocabulary (target, patch, undo) as Zod
  schemas that both the server and the card use. `StoredEvent` gains `meetingLink`.
  `describeRule` turns a repeat rule into "Weekly on Monday".
- **Application:** a new `events/application/` with the `EventEditRepository` port and four use
  cases: `createEvent`, `updateEvent`, `deleteEvent`, `undoEdit`. Each one checks ownership and
  returns the undo for what it did. An occurrence edit or delete makes or updates an exception row.
- **Infrastructure:** one migration adds `events.meeting_link` and recreates `import_events` with
  it; a second adds `restore_event` (undo of a delete). `SupabaseEventRepository` implements the
  new port. Google imports fill the link.
- **Presentation:** server actions in `src/app/(app)/event-action.ts`. An `EditorProvider` in the
  app layout replaces `CalendarSelection`. It holds the open event, the draft, saves still in
  flight, and the toast. The card is a Radix Popover. The side panel (Today), the sheet (Week) and
  phones use the same form.

**Tech Stack:** Next.js 16.4 (server actions, `revalidatePath`), Supabase (Postgres 17, RLS),
Zod 4, `radix-ui` Popover, Vitest 4, Playwright. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-08-stage-3c1-editing-design.md` (approved 2026-12-08).
Parent: `docs/superpowers/specs/2026-12-07-stage-3b-orbit-calendar-design.md` §2 3c (amended by
the 3c-1 spec §7).

## Global Constraints

**Layers and rules:** `.claude/rules/architecture.md`, `privacy-security.md`, `time.md`. Domain is
pure: ids come from the repository (`newId`), and there is no clock. Components never import
infrastructure, and they reach the server only through the actions in `event-action.ts`.

**Never written to Google or Canvas.** No task adds a call to either API except the read-only
mapping of the meeting link (Task 1).

**Values pinned by the spec**
- Fields: title; timed (start and end) or all day (start and end dates); area; location; meeting
  link; notes; busy or free. The repeat rule is shown read-only.
- Limits: title 1–500 characters (trimmed); location ≤ 500; notes ≤ 10,000; meeting link
  `http://` or `https://` only, ≤ 2,048. Empty location, link or notes are stored as null.
- The end is after the start. All-day end dates are exclusive when stored. The card shows the
  inclusive last day, so stored end = shown end + 1 day.
- Create: a click on empty time on the Today or Week timeline makes a new event. It starts at the
  half hour under the pointer (`Math.floor(minute / 30) * 30`, capped at 23:00) and ends 60 minutes
  later in absolute time. Its zone is the profile zone. If the developer hasn't picked an area,
  the area is `resolveAreaId(title, { defaultLifeAreaId: null }, areas)`.
- An empty title on a new event discards it. On an existing event, the old title is kept.
- An occurrence edit or delete changes that date only. "All day" is disabled on occurrences and
  exceptions, with the hint "Change all events in 3d".
- An exception is never hard-deleted by a delete; it gets `cancelled = true`. A one-off is
  deleted, and its `imports` row keeps `event_id = null`.
- An area edit sets `area_set_by_user = true`.
- Save on close: ✕, Escape, a click outside, opening another event, or a route or search-param
  change. No changes means no write and no toast.
- Changing the start (date or time) keeps the duration. Changing the end moves only the end.

**Copy** (verbatim)
- Toasts: "Event updated", "Event added", "Event deleted", each with the button "Undo".
  A failure reads "Couldn't save" with the button "Retry", plus a "Dismiss" button.
- Card: "Open details", "Delete", "Join", "All day", "Busy", "Free", "Add title" (title
  placeholder), "Change all events in 3d" (hint).
- Field labels: "Title", "Starts", "Ends", "Area", "Location", "Meeting link", "Notes", "Repeats".
- Rule text: "Daily", "Every 2 days", "Weekly on Monday", "Weekly on Monday and Wednesday",
  "Weekly on Monday, Wednesday and Friday", "Every 2 weeks on Tuesday", "Monthly on day 15",
  "Monthly on the second Tuesday", "Monthly on the last Friday", "Yearly on March 3". The end adds
  ", until Dec 31, 2026" or ", 10 times".

**Toasts:** one at a time, about 6 seconds, `role="status"` with `aria-live="polite"`. A newer
toast replaces an older one, along with its Undo. A failure toast stays until Retry or Dismiss,
and a success toast never replaces it. Retry resends every failed save. Dismiss drops them, and
the calendar shows the server's values again.

**Local database:** never run `pnpm db:reset`; it deletes the developer's local account and
Google connection. Apply migrations with `pnpm exec supabase migration up`.

**Privacy:** logs carry user id, event id and error codes only. They never carry titles, notes,
locations or links, and neither do error messages thrown from repositories.

## Review Focus

1. **A meeting link is never a script.** `javascript:alert(1)`, `data:…` and ` JavaScript:` with
   a leading space are refused by `MeetingLinkSchema` (Task 2) and by the check constraint (Task 1).
   Google's `hangoutLink` goes through the same schema and is null when it fails (Task 1).
2. **Another user's ids are refused.** That includes an area id that belongs to someone else (or
   is archived), and a series or event id of another user. The result is `not_found` /
   `validation_failed`, never a write. Test in Task 3 (application) and Task 4 (RLS).
3. **A forged occurrence start** (an `originalStart` the series never generates, or the wrong kind)
   is refused, so no orphan exception shows a phantom event. The check runs across the DST change
   of 2026-11-01. Test in Task 3.
4. **A save in flight survives navigation.** Change the title, then press "next day" (or open
   another event) before the save returns. The save finishes, the toast shows, and the block never
   shows the old title in between. Test in Task 6.
5. **An undone delete of a Canvas copy stays.** A later Google import of its twin does not replace
   it, because restore leaves `updated_at > created_at`. Test in Task 4.

---

### Task 1: Meeting link column, mapping and import

**Files:**
- Create: `supabase/migrations/20261209000000_events_meeting_link.sql`
- Modify: `src/infrastructure/db/database.types.ts` (`pnpm db:types`),
  `src/modules/events/domain/stored-event.ts`, `src/infrastructure/db/mappers.ts`,
  `src/modules/integrations/domain/google-mapping.ts`, `tests/unit/application/integrations-fakes.ts`
  (and any test builder of `StoredEvent`/`NewEvent` that `pnpm typecheck` flags)
- Test: `tests/integration/orbit-events.test.ts`, `tests/unit/domain/google-mapping.test.ts`

**Interfaces:**
- Produces:
  - `events.meeting_link text null`, with constraint `events_meeting_link_shape check
    (meeting_link ~* '^https?://\S+$' and char_length(meeting_link) <= 2048)`.
  - `import_events(uuid, jsonb, jsonb, uuid[])` recreated (`create or replace`, same signature,
    same grants). The body is the one from `20261208000003`, with `meeting_link` added to the
    insert column list and the select list (`e.meeting_link`).
  - `StoredEvent.meetingLink: string | null`. `NewEvent` inherits it.
  - `eventFromRow` reads `meeting_link`; `newEventToJson` writes `meeting_link`.
  - `MeetingLinkSchema` is defined in Task 2. Until then, the Google mapping imports it from
    `@/modules/events/domain/edit`, so **create `edit.ts` here with `MeetingLinkSchema` only**
    (Task 2 adds the rest):
    `export const MeetingLinkSchema = z.string().trim().max(2048).regex(/^https?:\/\/\S+$/i)`.

- [ ] **Step 1: Write the failing tests**
  - integration `describe("meeting_link")`: an insert with `https://meet.google.com/abc-defg-hij`
    succeeds; `javascript:alert(1)`, `ftp://x`, and a 2,049-character `https://` value each fail
    with code `23514`. `import_events` with an event JSON carrying `meeting_link` stores it.
  - google-mapping: `hangoutLink: "https://meet.google.com/abc"` → `meetingLink` equals it. No
    `hangoutLink`, plus `conferenceData.entryPoints: [{ entryPointType: "phone", uri: "tel:+1" },
    { entryPointType: "video", uri: "https://zoom.us/j/1" }]` → `"https://zoom.us/j/1"`.
    `hangoutLink: "javascript:alert(1)"` and no conference → `null`. Neither field → `null`.
- [ ] **Step 2: Run** `pnpm vitest run --project unit tests/unit/domain/google-mapping.test.ts`
  and `pnpm test:integration -- orbit-events`. Expected: FAIL.
- [ ] **Step 3: Implement.** Write the migration. Apply it with
  `pnpm exec supabase migration up`, then run `pnpm db:types`. Add `hangoutLink` and
  `conferenceData.entryPoints[] { entryPointType?, uri? }` (all optional) to `GoogleEventSchema`.
  The mapping takes the first candidate that passes `MeetingLinkSchema.safeParse`. Thread
  `meetingLink` through the mappers and the fakes.
- [ ] **Step 4: Run** the two commands and `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(events): meeting link column, filled from Google on import`.

### Task 2: Edit vocabulary and rule text (domain)

**Files:**
- Modify: `src/modules/events/domain/edit.ts`, `src/modules/events/domain/recurrence.ts`,
  `src/modules/events/domain/index.ts` (export `edit`)
- Test: `tests/unit/domain/edit.test.ts`, `tests/unit/domain/recurrence.test.ts`
  (`describe("describeRule")`)

**Interfaces:**
- Produces (`edit.ts`):
  ```ts
  export const TITLE_MAX = 500, LOCATION_MAX = 500, NOTES_MAX = 10_000, LINK_MAX = 2048;
  export const MeetingLinkSchema; // Task 1
  /** What an edit targets: a stored row (one-off or exception), or one date of a series. */
  export const EventRefSchema: z.ZodType<EventRef>;
  export type EventRef =
    | { kind: "event"; id: EventId }
    | { kind: "occurrence"; seriesId: EventId; originalStart: Instant | LocalDate };
  /** The card's timing: no zone (the server attaches it). */
  export type TimingInput =
    | { kind: "timed"; start: Instant; end: Instant }
    | { kind: "all_day"; startDate: LocalDate; endDate: LocalDate }; // end exclusive
  export const EventPatchSchema: z.ZodType<EventPatch>; // strict object, every key optional, at least one key
  export interface EventPatch {
    title?: string; timing?: TimingInput; lifeAreaId?: LifeAreaId | null;
    location?: string | null; meetingLink?: string | null; notes?: string | null; busy?: boolean;
  }
  export const NewEventInputSchema; // { title: string(1..500), timing: TimingInput, lifeAreaId, location, meetingLink, notes, busy }
  export const UpdateInputSchema;   // { target: EventRef, patch: EventPatch }
  export const DeleteInputSchema;   // { target: EventRef }
  /** What undoes an operation; made by the server, sent back as is. */
  export type Undo =
    | { kind: "delete"; eventId: EventId }
    | { kind: "patch"; eventId: EventId; fields: UndoFields }
    | { kind: "restore"; event: RestorableEvent; importId: string | null };
  export type UndoFields = Omit<EventPatch, "timing"> & {
    timing?: EventTiming; areaSetByUser?: boolean; cancelled?: boolean;
  };
  /** A deleted one-off, as restore_event takes it: no owner (the server sets it), no rule. */
  export type RestorableEvent = Omit<NewEvent, "rule" | "recurringEventId" | "originalStart"> & { createdAt: Instant };
  export const UndoSchema: z.ZodType<Undo>;
  ```
  Text fields are trimmed, and `""` becomes `null` (title excepted). Timing refines: timed
  `end > start`; all-day `startDate < endDate`.
- Produces (`recurrence.ts`): `export function describeRule(rule: RepeatRule, start: EventTiming, zone: TimeZoneId): string`,
  which returns the Global Constraints rule text. The ordinal names the start's weekday;
  "Yearly on" and "Monthly on day" use the start's local date in `zone`.

- [ ] **Step 1: Write the failing tests**
  - `MeetingLinkSchema`: accepts `https://meet.google.com/x` and `HTTP://a.b`; refuses
    `javascript:alert(1)`, `" javascript:alert(1)"`, `data:text/html,x`, `https://` (nothing
    after), and a value of 2,049 characters.
  - `EventPatchSchema`: `{}` → fails; `{ title: "  " }` → fails; `{ location: "" }` → parses to
    `{ location: null }`; `{ notes: "x".repeat(10_001) }` → fails; an unknown key `cancelled` →
    fails (strict); timed `end === start` → fails; all-day `endDate === startDate` → fails.
  - `UndoSchema` round-trips each of the three kinds, and refuses a `restore` whose event has a
    `rule`.
  - `describeRule`: each Global Constraints example, including COUNT (", 10 times") and UNTIL
    (", until Dec 31, 2026").
- [ ] **Step 2: Run** `pnpm vitest run --project unit tests/unit/domain/edit.test.ts tests/unit/domain/recurrence.test.ts`.
  Expected: FAIL.
- [ ] **Step 3: Implement** the schemas and `describeRule`.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(events): edit targets, patches, undo and rule text`.

### Task 3: Editing use cases (application)

**Files:**
- Create: `src/modules/events/application/ports.ts`, `src/modules/events/application/edit-events.ts`,
  `src/modules/events/application/index.ts`
- Modify: `tests/unit/application/integrations-fakes.ts` (`FakeEventRepository` implements the new port too)
- Test: `tests/unit/application/edit-events.test.ts`

**Interfaces:**
- Consumes: Task 2 schemas and types; `occurrences` and `EventTiming` (events domain);
  `requireActor` and `requireOwned` (shared/application); `ProfileRepository` and
  `LifeAreaRepository` ports as `deps()` already provides them.
- Produces:
  ```ts
  // ports.ts
  export type OwnedEvent = StoredEvent & { ownerId: UserId };
  /** Every write is scoped to `ownerId`; a write that matches no row throws DomainError("not_found"). */
  export interface EventEditRepository {
    newId(): EventId;
    get(id: EventId): Promise<OwnedEvent | null>;
    findException(ownerId: UserId, seriesId: EventId, originalStart: Instant | LocalDate): Promise<OwnedEvent | null>;
    insert(ownerId: UserId, event: NewEvent): Promise<void>;
    update(ownerId: UserId, id: EventId, fields: StoredFields): Promise<void>;
    /** Hard delete. Callers only pass one-offs and exceptions they just created. */
    remove(ownerId: UserId, id: EventId): Promise<void>;
    /** The imports row that points at the event, if any. */
    importIdOf(ownerId: UserId, eventId: EventId): Promise<string | null>;
    /** Re-inserts a deleted one-off with its id, counted as edited, and re-links `importId`. */
    restore(ownerId: UserId, event: RestorableEvent, importId: string | null): Promise<void>;
  }
  export type StoredFields = Partial<Pick<StoredEvent,
    "title" | "timing" | "lifeAreaId" | "areaSetByUser" | "location" | "meetingLink" | "notes" | "busy" | "cancelled">>;
  export interface EditDeps { events: EventEditRepository; profiles: ProfileRepository; areas: LifeAreaRepository }

  // edit-events.ts: every input is `unknown` and parsed here (validation_failed on a bad parse)
  export function createEvent(actor: Actor | null, input: unknown, deps: EditDeps): Promise<{ id: EventId; undo: Undo }>;
  export function updateEvent(actor: Actor | null, input: unknown, deps: EditDeps): Promise<{ undo: Undo }>;
  export function deleteEvent(actor: Actor | null, input: unknown, deps: EditDeps): Promise<{ undo: Undo }>;
  export function undoEdit(actor: Actor | null, input: unknown, deps: EditDeps): Promise<void>;
  ```
  Rules the tests pin:
  - **Zone:** a timed `TimingInput` gets the existing event's `timeZone`. A new event, or a
    switch from all-day to timed, gets the profile zone.
  - **Area:** `lifeAreaId` must be one of the actor's areas that isn't archived; otherwise
    `validation_failed`. Patching it sets `areaSetByUser: true`. A new event gets
    `areaSetByUser: true` only when the input names an area.
  - **Target `event`:** `requireOwned(actor, await get(id))`. A series row (`rule !== null`) is
    `validation_failed` (series edits are 3d). For an exception, a timing kind other than its
    current kind is `validation_failed`.
  - **Target `occurrence`:** the series must be the actor's and have a rule. `originalStart` must
    equal an occurrence that `occurrences()` generates in a window around it; otherwise
    `validation_failed`. If an exception exists, it is updated. Otherwise a new exception is
    inserted: it copies the series' title, notes, location, meetingLink, busy, lifeAreaId and
    areaSetByUser, takes the occurrence's timing, and has `recurringEventId = seriesId`,
    `originalStart`, `rule: null` and `cancelled: false`. The patch is then applied to it.
  - **Undo:** `update` returns `{ kind: "patch", fields: <the stored values of exactly the
    patched fields, plus areaSetByUser when the area changed> }`. A new exception returns
    `{ kind: "delete", eventId: <exception id> }`. `create` returns `{ kind: "delete", eventId }`.
  - **Delete:** a one-off is removed after `importIdOf`, and undo is `restore` with the event as
    stored plus that import id. An existing exception gets `cancelled: true`, and undo is
    `patch { cancelled: false }`. An occurrence with no exception gets an inserted cancelled
    exception, and undo is `delete`.
  - **`undoEdit`:** parses `UndoSchema`. For `delete` and `patch`, the event must be the actor's
    (`requireOwned`), and `delete` refuses a series row. For `restore`, the owner is the actor.
    It never takes an owner from the input.

- [ ] **Step 1: Write the failing tests** (`describe` per use case; fakes, fixed ids, no clock).
  Use a weekly 9:00 `America/New_York` series viewed from an `America/Chicago` profile:
  - signed out → `unauthenticated`; another user's event, series or undo target → `not_found`
  - update a one-off's title → stored, undo restores the old title only
  - update an occurrence (2026-11-02T14:00:00Z, the first Monday after the DST change) →
    one exception with the series' fields and the new title, undo `delete`; a second update
    updates the same row (no second exception)
  - `originalStart` 2026-11-02T15:00:00Z (not generated), and an all-day date on a timed series
    → `validation_failed`, nothing written
  - all-day timing on an occurrence or exception → `validation_failed`
  - area edit → `areaSetByUser: true`; another user's area id, or an archived one →
    `validation_failed`
  - an empty title on update → `validation_failed` (the card drops it before sending)
  - create → zone is the profile zone, undo `delete`; `meetingLink: "javascript:x"` →
    `validation_failed`
  - delete one-off → removed, undo `restore` carries the import id; `undoEdit(restore)` → the
    event is back with the same id
  - delete an exception → `cancelled: true`, still stored; undo → `cancelled: false`
  - delete an occurrence → one cancelled exception; undo → removed
  - `undoEdit({ kind: "delete" })` on a series row → `validation_failed`
- [ ] **Step 2: Run** `pnpm vitest run --project unit tests/unit/application/edit-events.test.ts`.
  Expected: FAIL.
- [ ] **Step 3: Implement** the port, the use cases, and the fake (an in-memory `rows` with
  `ownerId`, plus a `restored` log of import ids).
- [ ] **Step 4: Run** the same command and `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(events): create, update, delete and undo use cases`.

### Task 4: Repository and restore

**Files:**
- Create: `supabase/migrations/20261209000001_restore_event.sql`, `tests/integration/event-editing.test.ts`
- Modify: `src/infrastructure/db/event-repository.ts` (`implements EventRepository, EventEditRepository`),
  `src/infrastructure/db/mappers.ts` (`storedFieldsToRow`), `database.types.ts`

**Interfaces:**
- Consumes: `EventEditRepository`, `StoredFields`, `RestorableEvent` (Tasks 2–3).
- Produces:
  - `restore_event(p_event jsonb, p_import_id uuid) returns void`, `security invoker`,
    `set search_path = ''`. It inserts one row with `owner_id = auth.uid()` (the JSON's owner is
    ignored), `created_at = least(p_event created_at, now() - interval '1 millisecond')` and
    `updated_at = now()`. Then it sets `event_id` on the `imports` row with `id = p_import_id`,
    `owner_id = auth.uid()` and `event_id is null`. Execute is revoked from public and anon, and
    granted to authenticated.
  - `storedFieldsToRow(fields: StoredFields)` maps a `timing` to all five timing columns (the
    other kind's columns are set to null), and every other field to its column.
  - Repository errors carry `error.code` only. A unique violation (`23505`) on an exception
    insert throws `DomainError("conflict")`.

- [ ] **Step 1: Write the failing tests** (two signed-in users A and B, as `orbit-events.test.ts` does):
  - B can't `get`, `update`, `remove` or `restore` A's event: get → null; the writes →
    `not_found` (0 rows), and A's row is unchanged
  - an update of title only → `updated_at > created_at`; an update of area only with
    `areaSetByUser: true` → also edited (the 0002 trigger must not keep it unedited)
  - import a Canvas event through `import_events`, delete it through the repository → the
    `imports` row remains with `event_id` null; `restore` → same id, the `imports` row points at
    it again, `updated_at > created_at`
  - an edited (title changed) Canvas copy is not replaced when `import_events` sends its Google
    twin with the copy's id in `p_replace`
  - **Review Focus 5:** after that restore, `import_events` with the Google twin and the
    restored id in `p_replace` leaves the restored event in place
  - `findException` finds an exception by an instant written with `+00:00` and by a `Z` string
  - a second exception insert for the same slot → `conflict`
- [ ] **Step 2: Run** `pnpm test:integration -- event-editing`. Expected: FAIL.
- [ ] **Step 3: Implement** the migration (apply with `pnpm exec supabase migration up`, then
  `pnpm db:types`) and the repository methods. Every query has `.eq("owner_id", ownerId)`, and
  `update`/`remove` use `.select("id")` to detect 0 rows.
- [ ] **Step 4: Run** the integration suite and `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(events): edit repository and restore_event`.

### Task 5: Calendar items carry what the editor needs

**Files:**
- Modify: `src/modules/events/domain/calendar.ts`
- Test: `tests/unit/domain/calendar.test.ts`

**Interfaces:**
- Produces, on `CalendarItem`:
  ```ts
  /** Events only (null for due items): what an edit targets. */
  ref: EventRef | null;
  /** Occurrences and exceptions: the series' rule text (describeRule); "Repeating event" when the series isn't loaded. */
  repeat: string | null;
  meetingLink: string | null;
  ```
  A one-off is `{ kind: "event", id }`. An exception is `{ kind: "event", id: exception.id }`,
  with `repeat` from its series. An expanded occurrence is `{ kind: "occurrence", seriesId,
  originalStart }`. `buildCalendar` gets the zone it already has for `describeRule`.

- [ ] **Step 1: Write the failing tests:** a one-off, an exception and an occurrence each get the
  `ref` and `repeat` above; a due item has `ref: null`, `repeat: null` and `meetingLink: null`;
  `meetingLink` is copied from the event.
- [ ] **Step 2: Run** `pnpm vitest run --project unit tests/unit/domain/calendar.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** in `place` and the due-item literal. Fix any component-test
  fixtures that `pnpm typecheck` flags (add the three fields as null).
- [ ] **Step 4: Run** `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(events): calendar items carry edit targets, rule text and link`.

### Task 6: Actions and the editor provider (save on close, pending, toasts)

**Files:**
- Create: `src/app/(app)/event-action.ts`, `src/components/editor/editor-provider.tsx`,
  `src/components/editor/draft.ts`, `src/components/editor/pending.ts`, `src/components/editor/toast.tsx`
- Modify: `src/app/(app)/layout.tsx` (wrap `main`, `AddBar` and `SyncOnOpen` in
  `<EditorProvider actions={{ create: createEventAction, … }}>`)
- Test: `tests/unit/editor-draft.test.ts`, `tests/unit/app/event-action.test.ts`,
  `tests/component/editor-provider.test.tsx`

**Interfaces:**
- Consumes: the use cases (Task 3), `deps()` from `data.ts` (`events`, `profiles` and `areas`
  already exist), `CalendarItem.ref` (Task 5).
- Produces:
  ```ts
  // event-action.ts ("use server"); each: getActor → use case → revalidatePath("/", "layout")
  export type ActionResult<T> = ({ ok: true } & T) | { ok: false };
  export function createEventAction(input: unknown): Promise<ActionResult<{ id: EventId; undo: Undo }>>;
  export function updateEventAction(input: unknown): Promise<ActionResult<{ undo: Undo }>>;
  export function deleteEventAction(input: unknown): Promise<ActionResult<{ undo: Undo }>>;
  export function undoEventAction(input: unknown): Promise<ActionResult<object>>;
  ```
  Each one catches every error. It logs `events.<op>_failed` with `{ userId, eventId?, code }`
  only, and returns `{ ok: false }`.
  ```ts
  // draft.ts (pure, client-safe)
  export interface Draft { title: string; allDay: boolean; startDate: LocalDate; startMinute: number;
    endDate: LocalDate; endMinute: number; lifeAreaId: LifeAreaId | null; areaPicked: boolean;
    location: string; meetingLink: string; notes: string; busy: boolean }
  export function draftFrom(item: CalendarItem, zone: TimeZoneId): Draft; // all-day endDate shown inclusive
  export function newDraft(date: LocalDate, minute: number, zone: TimeZoneId): Draft; // half hour, +60 min absolute
  export function withStart(draft: Draft, date: LocalDate, minute: number, zone: TimeZoneId): Draft; // keeps duration
  export function timingOf(draft: Draft, zone: TimeZoneId): TimingInput; // wallTimeToInstant; inclusive → exclusive
  /** The changed fields, or null. An empty title is dropped (keep the old one). */
  export function patchOf(before: Draft, after: Draft, zone: TimeZoneId): EventPatch | null;

  // pending.ts (pure)
  export interface Pending { updated: Map<string, CalendarItem>; deleted: Set<string>; created: CalendarItem[] }
  export function applyPending(days: readonly CalendarDay[], pending: Pending): CalendarDay[];

  // editor-provider.tsx
  export interface EditorActions { create; update; delete; undo } // the four actions' types
  export function EditorProvider(props: { actions: EditorActions; children: ReactNode }): JSX.Element;
  export function useEditor(): {
    open: { item: CalendarItem; isNew: boolean; mode: "card" | "panel" } | null;
    draft: Draft | null;
    select(item: CalendarItem, from: HTMLElement): void; // closes (saves) the open one first
    createAt(date: LocalDate, minute: number, from: HTMLElement): void;
    change(next: Partial<Draft>): void;
    showDetails(): void; // card → panel, same draft, no save
    close(): void;       // saves the patch, or creates, or discards an untitled new event
    remove(): void;      // delete, then close without saving the draft
    withPending(days: readonly CalendarDay[]): CalendarDay[]; // applyPending with the provider's state
    zone: TimeZoneId; areas: readonly LifeArea[];
  };
  /** Views call this so the layout-level provider knows the profile zone and areas. */
  export function useEditorContext(zone: TimeZoneId, areas: readonly LifeArea[]): void;
  ```
  The provider closes on `usePathname()` / `useSearchParams()` change. On close, focus returns to
  the opener. The views pass `zone` and `areas` in with `useEditorContext`, because the layout
  doesn't load them. A due item opens with `mode: "panel"` and no draft
  (read-only).

- [ ] **Step 1: Write the failing tests**
  - `draft`: `newDraft("2026-11-01", 95, "America/New_York")` → start 1:30 (the first one,
    `05:30Z`), and `timingOf` ends at `06:30Z`. `withStart` on a 75-minute draft keeps 75
    minutes. An all-day item 12-24 → 12-26 shows an inclusive end of 12-25, and `timingOf` gives
    back 12-26. `patchOf` with nothing changed → null. Only the location changed →
    `{ location }`. A title of `"  "` → no `title` key. Run these with the machine zone set to
    `Asia/Tokyo` (`process.env.TZ`) to prove nothing depends on it.
  - `event-action`: with `getActor` and the use cases mocked as `sync-action` tests do, success →
    `{ ok: true, undo }` and `revalidatePath("/", "layout")`; a throw → `{ ok: false }`, with a
    logger call carrying no title (assert the logged object's keys are `userId`, `eventId`,
    `code` only).
  - provider (fake actions): open, change the title, close → `update` called once with only the
    title. Close with no change → no call and no toast. On success the toast reads "Event
    updated" and "Undo"; clicking Undo calls `undo` with the returned payload. A rejected
    update → "Couldn't save" + "Retry". Retry calls again with the same input; Dismiss removes
    the overlay. A success after a failure doesn't replace the failure toast. **Review Focus 4:**
    an update that hasn't resolved yet shows the new title through `withPending`; a search-param
    change while open saves, and the toast still shows after the view unmounts. A new event
    closed with an empty title → no `create` call.
- [ ] **Step 2: Run** `pnpm vitest run --project unit tests/unit/editor-draft.test.ts tests/unit/app/event-action.test.ts`
  and `pnpm vitest run --project component tests/component/editor-provider.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.** The toast is a fixed region, bottom-centre, above `AddBar` on phones.
  It auto-hides after 6 s; failure toasts don't hide.
- [ ] **Step 4: Run** the same commands and `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(events): save-on-close editor state, actions and toasts`.

### Task 7: The card, the form, and opening events everywhere

**Files:**
- Create: `src/components/editor/event-form.tsx`, `src/components/editor/event-card.tsx`
- Modify: `event-block.tsx`, `all-day-row.tsx`, `week-top-row.tsx`, `due-list.tsx`,
  `today-view.tsx`, `week-view.tsx`, `month-grid.tsx` (all in `src/components/calendar/`).
  Delete `calendar-selection.tsx` (replaced by `useEditor`).
- Test: `tests/component/event-card.test.tsx`; update `calendar-blocks`, `today` and `week`
  component tests that used `CalendarSelection`

**Interfaces:**
- Consumes: `useEditor` (Task 6), `describeRule` text via `item.repeat` (Task 5).
- Produces:
  - `EventForm({ variant: "card" | "panel" })` renders, in order: title ("Add title"
    placeholder, focused when `isNew`); "All day" switch (disabled with the hint "Change all
    events in 3d" when `item.ref.kind === "occurrence"` or `item.repeat !== null`); "Starts" and
    "Ends" as native `<input type="date">` and `<input type="time">` (no times when all day);
    "Repeats" text when `item.repeat`; "Area" select ("No area" plus the active areas); "Location";
    "Meeting link", with "Join" (`<a target="_blank" rel="noopener noreferrer">`) when it parses;
    "Notes" (a textarea: 3 rows on the card, 8 in the panel); a "Busy" / "Free" toggle. The panel
    variant also shows "From …" as `EventPanel` does now. Footer: "Delete", then "Open details"
    (card only).
  - `EventCard` is a Radix `Popover.Root open` with a `Popover.Anchor` (a virtual ref to the
    opener's rect), `side="right"`, `align="start"` and `collisionPadding={12}`. `onEscapeKeyDown`
    and `onInteractOutside` call `close()`. It is rendered by the views when `open.mode === "card"`.
    The card shows on viewports wider than 760px; at 760px and below, `select` opens straight in
    `"panel"` mode.
  - `EventBlock`: a wrapper `div` with the select `<button data-event-block>` filling it. When
    `item.meetingLink` is set and the block is ≥ 30 px tall, a sibling "Join" link sits top-right.
  - Month: each cell's day number stays a `Link` to the day; each item becomes a `<button>` that
    calls `select`. The cell is no longer one big link.

- [ ] **Step 1: Write the failing tests** (`event-card.test.tsx`, fake actions):
  - clicking a block opens a dialog with the fields above, holding the item's values
  - typing a title then pressing Escape → one `update` with `{ title }`, and focus is back on the block
  - clicking outside the card saves; opening another block saves the first, then opens the second
  - an occurrence item → "All day" disabled and the hint shown; "Repeats" shows "Weekly on Monday"
  - a meeting link shows "Join" with that `href`, `target="_blank"` and `rel` containing `noopener`;
    `javascript:alert(1)` typed into the field shows no Join link and isn't saved (the patch omits it
    and the field shows invalid)
  - "Delete" → `delete` called with the item's ref, then "Event deleted" + "Undo"
  - a due item opens the read-only panel; no form, no Delete
  - a Month item button opens the card; the day number still links to `/?date=…`
- [ ] **Step 2: Run** `pnpm vitest run --project component`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(calendar): edit events in a card from Today, Week and Month`.

### Task 8: Side panel, sheet, phones, and click to create

**Files:**
- Modify: `selected-event-panel.tsx`, `event-sheet.tsx`, `day-timeline.tsx`, `week-grid.tsx`,
  `today-view.tsx`, `week-view.tsx` (in `src/components/calendar/`)
- Create: `src/components/calendar/slot.ts`
- Test: `tests/component/event-panel-editing.test.tsx`, `tests/unit/slot.test.ts`

**Interfaces:**
- Consumes: `useEditor` and `EventForm` (Tasks 6–7).
- Produces:
  - `SelectedEventPanel` shows `EventForm variant="panel"` when `open.mode === "panel"` and the
    item is an event; for a due item it shows `EventPanel` read-only as now. Its ✕ calls `close()`.
  - `slotAt(offsetY: number, timelineStartMinute: number): number`, the minute of day under the
    pointer, floored to the half hour and capped at 23 × 60.
  - `DayTimeline` (and each Week day column): a click whose target is the timeline background
    (not a block) calls `createAt(date, slotAt(...), target)`. When an editor is already open, the
    click only closes it. While `open.isNew`, a draft block (`data-draft-block`, the area colour,
    the draft's title or "(No title)") sits at the draft's time and is the card's anchor.
  - The timeline background stays mouse-only. Keyboard users create with the existing "Add" bar
    (it is unchanged in 3c-1).

- [ ] **Step 1: Write the failing tests**
  - `slotAt`: 0 → 0; 95 min → 90; 1,439 → 1,380.
  - panel: "Open details" moves the same draft (typed text kept) into the side panel without a
    save; closing the panel saves once. On Week, the same happens in the sheet.
  - phone (`matchMedia` max-width 760 px mocked true): clicking a block opens the panel or
    sheet, never the card.
  - create: clicking empty time at 10:47 on Today opens a card whose draft runs 10:30–11:30 and
    whose title is focused. Typing "Gym" sets the Fitness area (title rule). Escape → `create`
    with that timing and area, then "Event added" + "Undo". Escape with an empty title → no call.
  - a click on empty time while a card is open closes it and makes nothing.
- [ ] **Step 2: Run** `pnpm vitest run --project unit tests/unit/slot.test.ts` and
  `pnpm vitest run --project component`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(calendar): editable side panel and sheet, click empty time to create`.

### Task 9: End-to-end, docs, verification

**Files:**
- Create: `tests/e2e/editing.spec.ts`
- Modify: `docs/DATA_MODEL.md` (`meeting_link`, `restore_event`, what counts as edited),
  `docs/superpowers/specs/2026-12-07-stage-3b-orbit-calendar-design.md` (§2 3c: the spec §7
  amendment, verbatim: "changes save together when the card or panel closes"),
  `docs/ROADMAP.md` (3c-1 done, if it tracks stages)

- [ ] **Step 1: Write the E2E tests** (signed-in helper as `calendar.spec.ts`; the test user's
  profile zone is `America/New_York` and the browser runs with `timezoneId: "Asia/Tokyo"`):
  - click empty time at 14:00 on Today, type "Study block", press Escape → "Event added"; reload
    → the block is at 14:00.
  - seed a Google-imported one-off through `import_events` (admin client, as the integration
    helpers do), open it, set the location to "Room 210", close; run the sync job's import of the
    same page again → the location is still "Room 210".
  - seed a weekly series; open one date, Delete → that date is gone and the next week's is still
    there; Undo → it is back.
  - axe check (as `accessibility.spec.ts` does) with the card open.
- [ ] **Step 2: Run** `pnpm test:e2e -- editing`. Expected: PASS (on a failure, fix the code, not the test).
- [ ] **Step 3: Update the docs** listed above.
- [ ] **Step 4: Verify everything:** `pnpm check`, `pnpm test:integration`, `pnpm test:e2e`,
  `pnpm build`. Expected: all pass. Then look at Today and Week in the running dev server, using
  the developer's own data, and screenshot the card and the panel. Delete the screenshots after
  checking, because they show personal events.
- [ ] **Step 5: Commit** `test(e2e): editing flows; docs: 3c-1 data model and spec amendment`.
