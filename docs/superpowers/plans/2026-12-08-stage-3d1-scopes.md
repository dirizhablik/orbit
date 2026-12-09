# Stage 3d-1: The Three Choices Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every change to an occurrence of a repeating event (a drag, a resize, a card edit, a delete,
in Today and Week) asks "This event / This and following events / All events", and the chosen scope
is saved all at once, with Undo.

**Architecture:**
- **Domain plans, the database writes.** `src/modules/events/domain/series-edit.ts` turns (series,
  its exceptions, the chosen occurrence, a change, a scope) into an ordered list of row writes, and
  inverts a list for Undo. Pure, no clock.
- **One Postgres function** `apply_series_edit(p_writes jsonb)` applies a list in one transaction,
  owner from `auth.uid()`, like `restore_event`. The exception keys become deferrable so re-keying
  never collides mid-list.
- **The edit use cases take a `scope`.** `"this"` is 3c's path, unchanged. `"following"` and `"all"`
  load the series and its exceptions, plan, apply, and return `{ kind: "series", writes }` as Undo.
- **The editor provider asks.** A drag or resize *holds* its save in the pending overlay (the block
  stays at its new place) while a Radix AlertDialog asks; a choice sends it, Cancel drops it and FLIP
  slides the block back. The card and Delete ask before closing.

**Tech Stack:** Next.js 16.4, React 19, Supabase (Postgres, plpgsql, RLS), `radix-ui` AlertDialog
(already installed), Vitest 4 (jsdom), Playwright. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-08-stage-3d-repeats-design.md` (approved 2026-12-08), §1–§5.4
and §5.6; §5.5 (the repeat editor) is 3d-2. Builds on the 3c-1 and 3c-2 plans.

## Global Constraints

**Layers and rules:** `.claude/rules/architecture.md`, `privacy-security.md`, `time.md`. Components
reach the server only through the editor provider's actions. Nothing is written to Google or Canvas.
No log or telemetry carries a title, note, location or link. Never run `pnpm db:reset`: apply
migrations with `pnpm exec supabase migration up`, then `pnpm db:types`.

**Values pinned by the spec**
- Scopes: `type Scope = "this" | "following" | "all"`. An input without `scope` is `"this"`.
- Asked only when the item repeats (`item.repeat !== null`: occurrences and exceptions).
- On the series' first occurrence "This and following events" is not offered (it is All events), and
  the server treats `"following"` there as `"all"`. A change only a series can take (here: the All day
  switch, i.e. a timing kind change) does not offer "This event".
- Rule math happens in the series' zone (`series.timing.timeZone`; for an all-day series, plain dates).
- All events, timing: every occurrence gets the chosen one's new wall-clock time and duration, even
  when the chosen one is an already-moved exception. A day move changes only the dragged weekday of a
  weekly rule (Mon/Wed/Fri, Fri → Sat = Mon/Wed/Sat); onto a day already in the rule, they merge
  (Fri → Wed = Mon/Wed). Daily: the start shifts by the days moved. Monthly "on day N": the new
  day of month. Monthly "nth weekday": the new weekday, nth from the new date (≥ 29th, or a rule that
  was `-1`, stays `-1` when the new date is in the month's last 7 days). Yearly: the new month and day.
- If the new rule doesn't produce the series' start date, the start moves to the first date it
  produces on or after the candidate start.
- All events, other fields: written to the series and every exception; cancelled stay cancelled.
- All events, exceptions: re-keyed to where their occurrence now falls; an unmoved exception (its
  timing equals its original occurrence's) takes the new timing, a moved one keeps its own. Dropped
  when: the rule's shape changes (All day switch), two weekdays merge (the dragged day's), or a
  monthly/yearly day changes *(plan's call: the spec's "re-keyed" is kept for time changes and
  daily/weekly day moves; a monthly/yearly anchor change is treated as a shape change)*.
- This and following: the old series ends the day before `cut = min(chosen original date, new first
  date)`. Timed `UNTIL` = `wallTimeToInstant(cut, 0, zone)` minus 1 second; all-day `UNTIL` =
  `addDays(cut, -1)`. A `COUNT` rule: the old series gets that `UNTIL`; the new one
  `count - (occurrences generated before cut)`; `never` and a later `UNTIL` carry over unchanged.
- This and following, exceptions on or after `cut`: changed ones are deleted; cancelled ones move to
  the new series (re-keyed the same way); all dropped on a shape change. The chosen exception, if any:
  its fields plus the patch become the new series' fields, and its row is deleted. Earlier exceptions
  stay.
- Deletes: This and following = the old series' `UNTIL` and every exception on or after `cut`
  deleted. All events = every exception, then the series, deleted.
- Every row `apply_series_edit` inserts counts as edited (`updated_at > created_at`); an update counts as edited when it changes a stored value (the existing `events_set_updated_at` trigger keeps a no-op update unedited). *(Amended during the build.)*
  An insert with `createdAt` (Undo) keeps it, as `restore_event` does; an insert with `importIds`
  re-links those `imports` rows (owner's, `event_id is null` only).

**Copy** (verbatim; times from `formatClock` in the profile's time format; `<Day> ` only when a move
changes the date, as in 3c-2)
- Dialog titles: "Change repeating event", "Delete repeating event". Buttons: "This event",
  "This and following events", "All events", "Cancel".
- Move: "Moved Gym to 3:15pm" (this) · "Moved this and following Gym events to 3:15pm" · "Moved all
  Gym events to Thu 3:15pm". Untitled: "Moved it to 3pm" · "Moved this and following events to 3pm"
  · "Moved all events to 3pm".
- Resize: "Databases now ends at 4pm" · "This and following Databases events now end at 4pm" · "All
  Databases events now end at 4pm". Untitled: "It now ends at 4pm" · "This and following events now
  end at 4pm" · "All events now end at 4pm".
- The 3c-2 overlap suffix (". It overlaps Databases.") on all of them.
- Card: "Event updated" · "This and following events updated" · "All events updated". Delete: "Event
  deleted" · "This and following events deleted" · "All events deleted".

## Review Focus

1. **Exception keys colliding while re-keying** (a daily series with exceptions on Dec 9 and Dec 10,
   moved one day later with All events): saved, no unique-key error. Test in Task 4.
2. **Daylight saving:** "All events" on a New York series moved in December keeps 11:30pm on a June
   date, and This and following across the November change keeps the wall time. Tests in Task 2/3.
3. **Cancel after a drag:** the block slides back, nothing is sent, no toast, and a later drag of the
   same event saves normally. Test in Task 7.
4. **Something else tries to close while the dialog is open** (Escape reaching the card, a route
   change, opening another event): no second dialog, nothing saved until a choice. Test in Task 6.
5. **Undo of "All events deleted" for an imported series:** the series and its exceptions come back
   with their ids, the imports link is restored, and a later `import_events` neither duplicates nor
   overwrites them. Test in Task 4.

---

### Task 1: Rule helpers

**Files:**
- Modify: `src/modules/events/domain/recurrence.ts`
- Test: `tests/unit/domain/recurrence.test.ts`

**Interfaces:**
- Produces: `firstRuleDate(rule: RepeatRule, anchor: LocalDate, from: LocalDate): LocalDate | null`
  — the first date ≥ `from` a series starting `anchor` generates, ignoring `rule.end` and not counting
  `anchor` itself unless the rule produces it (unlike `occurrences`, which always yields the start).
  `countBefore(series: { timing: EventTiming; rule: RepeatRule }, cut: LocalDate): number` — how many
  occurrences the series generates on dates before `cut` (the start included), for COUNT splits.

- [ ] **Step 1: Write the failing tests**

```ts
describe("firstRuleDate", () => {
  const weekly = (days: Weekday[]): RepeatRule =>
    ({ freq: "weekly", interval: 1, days, weekStart: "MO", end: { kind: "never" } });
  it("skips a start the rule doesn't produce", () => {
    // Tuesday 2026-12-08; the rule became Wednesdays.
    expect(firstRuleDate(weekly(["WE"]), d("2026-12-08"), d("2026-12-08"))).toBe("2026-12-09");
  });
  it("keeps a start the rule produces", () => {
    expect(firstRuleDate(weekly(["TU"]), d("2026-12-08"), d("2026-12-08"))).toBe("2026-12-08");
  });
  it("keeps the phase of an every-2-weeks rule", () => {
    const rule = { ...weekly(["TU"]), interval: 2 };
    expect(firstRuleDate(rule, d("2026-12-08"), d("2026-12-09"))).toBe("2026-12-22");
  });
  it("monthly on the 31st skips months without one", () => {
    const rule: RepeatRule = { freq: "monthly", interval: 1, on: { kind: "day" }, end: { kind: "never" } };
    expect(firstRuleDate(rule, d("2026-01-31"), d("2026-02-01"))).toBe("2026-03-31");
  });
});
describe("countBefore", () => {
  it("counts the start and generated dates before the cut", () => {
    const series = { timing: timedNY("2026-12-07T09:00", "2026-12-07T10:00"), rule: dailyCount(10) };
    expect(countBefore(series, d("2026-12-10"))).toBe(3); // Dec 7, 8, 9
  });
});
```

- [ ] **Step 2: Run** `pnpm vitest run tests/unit/domain/recurrence.test.ts` — FAIL (not exported).
- [ ] **Step 3: Implement** both in `recurrence.ts`, reusing the existing date generator that
  `occurrences` steps through (`fromStart` and its helpers) rather than a second rule engine.
- [ ] **Step 4: Run** the same command — PASS; `pnpm typecheck` clean.
- [ ] **Step 5: Commit** `feat(events): firstRuleDate and countBefore for series splits`

---

### Task 2: Series planner, All events

**Files:**
- Create: `src/modules/events/domain/series-edit.ts`
- Modify: `src/modules/events/domain/index.ts` (export it)
- Test: `tests/unit/domain/series-edit.test.ts`

**Interfaces:**
- Consumes: Task 1; `occurrences`, `wallTimeToInstant`, `RepeatRule`, `StoredEvent`, `NewEvent`,
  `Occurrence`.
- Produces (later tasks import these exact names from `@/modules/events/domain`):

```ts
export type Scope = "this" | "following" | "all";
/** Stored columns a series write may set. */
export type SeriesFields = Partial<Pick<StoredEvent,
  "title" | "timing" | "lifeAreaId" | "areaSetByUser" | "location" | "meetingLink" | "notes" |
  "busy" | "cancelled" | "rule" | "recurringEventId" | "originalStart">>;
export type SeriesWrite =
  | { op: "insert"; row: NewEvent & { createdAt?: Instant }; importIds?: string[] }
  | { op: "update"; id: EventId; fields: SeriesFields }
  | { op: "delete"; id: EventId };
export interface SeriesEdit {
  series: StoredEvent;                 // rule !== null
  exceptions: readonly StoredEvent[];  // every row with recurringEventId === series.id
  chosen: Occurrence;                  // as the series generates it (originalStart + timing)
  change: { kind: "update"; fields: SeriesFields } | { kind: "delete" };
  scope: "following" | "all";
  newId: () => EventId;
}
export function planSeriesEdit(edit: SeriesEdit): SeriesWrite[];
```

`change.fields.timing`, when present, is the chosen occurrence's new `EventTiming`. The chosen
occurrence's exception (if any) is the one in `exceptions` whose `originalStart` equals
`chosen.originalStart`.

- [ ] **Step 1: Write the failing tests** (`scope: "all"`). Fixtures: a New York daily "Sleep"
  10:45pm–7:15am from 2026-12-01, a weekly Mon/Wed/Fri "Class" 10–11am from 2026-12-07, a monthly
  "on day 8" and a monthly "2nd Tuesday" series, an all-day weekly series. Assert the writes exactly
  (`toEqual`), e.g.:
  - `"a time change moves the series start to the new wall time and keeps it across DST"`: Sleep's
    Dec 8 occurrence → 11:30pm–7:15am: one update of the series with `timing.start` =
    `2026-12-02T04:30:00Z` (Dec 1 11:30pm EST); `occurrences` of the result on 2027-06-08 starts at
    `2027-06-09T03:30:00Z` (11:30pm EDT).
  - `"a weekly day move changes only the dragged weekday"`: Class's Fri Dec 11 → Sat Dec 12 same time:
    rule `days` = `["MO","WE","SA"]`, start unchanged (Monday).
  - `"a day move onto a day in the rule merges, dropping that day's exceptions"`: Fri → Wed:
    `days: ["MO","WE"]`; a Friday exception is deleted, a Monday exception stays.
  - `"a dragged start weekday moves the start to the first date the new rule produces"`: Class's Mon
    Dec 7 → Tue Dec 8: `days: ["TU","WE","FR"]`, start date 2026-12-08.
  - `"monthly on day 8 moved to the 10th becomes on the 10th"` and `"2nd Tuesday moved to a Thursday
    becomes 2nd Thursday"`, both deleting the series' exceptions.
  - `"a moved exception is chosen: every occurrence takes its new time"`: a daily 9:00 series whose
    Dec 9 exception is at 10:00, dragged to 11:00 → series start time 11:00; the exception is re-keyed
    to `originalStart` Dec 9 11:00 with `timing` Dec 9 11:00–12:00 (it now matches its occurrence).
  - `"exceptions are re-keyed; a moved one keeps its own time, an unmoved retitled one takes the new
    time"`.
  - `"other fields go to the series and every exception; cancelled ones stay cancelled"`.
  - `"switching to all day drops every exception and turns UNTIL into a date"`.
  - `"delete all deletes every exception, then the series"`.
- [ ] **Step 2: Run** `pnpm vitest run tests/unit/domain/series-edit.test.ts` — FAIL.
- [ ] **Step 3: Implement** `planSeriesEdit` for `scope: "all"` (throw for `"following"` until Task 3).
  Order of writes: inserts, then updates, then deletes (exceptions before their series).
- [ ] **Step 4: Run** — PASS; `pnpm typecheck` clean.
- [ ] **Step 5: Commit** `feat(events): plan All events edits of a series`

---

### Task 3: Series planner, This and following, and Undo

**Files:**
- Modify: `src/modules/events/domain/series-edit.ts`
- Test: `tests/unit/domain/series-edit.test.ts`

**Interfaces:**
- Produces:
  `invertWrites(writes: readonly SeriesWrite[], before: ReadonlyMap<EventId, StoredEvent>,
  importIds: ReadonlyMap<EventId, string[]>): SeriesWrite[]` — the writes that restore `before`:
  reversed order; insert ↔ delete (a deleted row comes back with its `createdAt` and `importIds`);
  an update ↔ an update of the same keys to their `before` values.

- [ ] **Step 1: Write the failing tests** (`scope: "following"`):
  - `"ends the old series the day before and starts a new one at the chosen date"`: Sleep's Dec 8 →
    11:30pm: old series `rule.end = { kind: "until", until: "2026-12-08T04:59:59Z" }` (Dec 7 11:59:59pm
    EST); an inserted series with `newId()`, start Dec 8 11:30pm, the old rule.
  - `"a move to an earlier day cuts before the new first date"`: daily Dec 10 → Dec 9 with following:
    old `UNTIL` is the end of Dec 8; the new series starts Dec 9.
  - `"COUNT splits into UNTIL and the remaining count"`: daily ×10 from Dec 7, chosen Dec 10 →
    old until end of Dec 9, new `count: 7`.
  - `"changed exceptions after the cut are deleted; cancelled ones move to the new series"`: assert a
    cancelled Dec 12 exception gets `recurringEventId: <new id>` and its re-keyed `originalStart`.
  - `"the chosen exception's fields and the patch make the new series; its row is deleted"`.
  - `"keeps the wall time across the November change"` (a New York series split on Oct 30, moved by
    an hour, checked on Nov 5).
  - `"delete following sets UNTIL and deletes the exceptions from the cut"`.
  - `"on the first occurrence it plans as All events"` (same writes as `scope: "all"`).
  - `"invertWrites restores every row"`: apply the writes and then the inverse to an in-memory table
    (a helper in the test file) and compare with the starting rows, for an All events move, a
    following split with re-keyed exceptions, and a delete all with an `importIds` entry.
- [ ] **Step 2: Run** `pnpm vitest run tests/unit/domain/series-edit.test.ts` — FAIL.
- [ ] **Step 3: Implement** the `"following"` branch and `invertWrites`.
- [ ] **Step 4: Run** — PASS; `pnpm typecheck` clean.
- [ ] **Step 5: Commit** `feat(events): plan This and following edits and their Undo`

---

### Task 4: `apply_series_edit` and the repository

**Files:**
- Create: `supabase/migrations/20261210000000_apply_series_edit.sql`
- Modify: `src/infrastructure/db/database.types.ts` (`pnpm db:types`)
- Modify: `src/infrastructure/db/mappers.ts`, `src/infrastructure/db/event-repository.ts`
- Modify: `src/modules/events/application/ports.ts`
- Modify: `docs/DATA_MODEL.md` (the functions list and the deferrable keys)
- Test: `tests/integration/event-editing.test.ts`

**Interfaces:**
- Consumes: `SeriesWrite` (Task 2).
- Produces on `EventEditRepository`:
  - `seriesExceptions(ownerId: UserId, seriesId: EventId): Promise<OwnedEvent[]>`
  - `importIdsOf(ownerId: UserId, eventIds: readonly EventId[]): Promise<Map<EventId, string[]>>`
  - `applySeriesWrites(ownerId: UserId, writes: readonly SeriesWrite[]): Promise<void>` — the owner
    comes from the session (as `restore`); `ownerId` is unused and documented so.

- [ ] **Step 1: Write the failing integration tests** (two users, as the existing suite does):
  - `"applies an insert, update and delete list in one transaction"`.
  - `"a list with one failing write changes nothing"` (an update of a missing id last).
  - `"B's list can't update or delete A's rows, and an owner_id in a row is ignored"`.
  - `"re-keying exceptions onto each other's slots saves"` (Review Focus 1: shift Dec 9 → 10 and
    Dec 10 → 11 in one list).
  - `"undo of a deleted imported series restores rows, ids, createdAt and the imports link, and
    import_events neither duplicates nor replaces them"` (Review Focus 5).
  - `"inserted and updated rows count as edited"` (`updated_at > created_at`).
- [ ] **Step 2: Run** `pnpm test:integration` — FAIL.
- [ ] **Step 3: Write the migration.** Drop and re-add `events_exception_at_key` and
  `events_exception_date_key` as `unique (...) deferrable initially immediate` (no `on conflict` uses
  them). `create function public.apply_series_edit(p_writes jsonb) returns void`, `language plpgsql`,
  `security invoker`, `set search_path = ''`: raise `28000` when `auth.uid()` is null; `set constraints
  public.events_exception_at_key, public.events_exception_date_key deferred`; for each element in
  order: `insert` (from `jsonb_populate_record(null::public.events, row)`, owner `auth.uid()`,
  `created_at = least(coalesce(row.created_at, now()), now() - interval '1 millisecond')`,
  `updated_at = now()`, then re-link `importIds` as `restore_event` does), `update` (only the keys
  present in `fields` change; `where id = … and owner_id = auth.uid()`; raise `P0002` when no row),
  `delete` (same filter and raise). `revoke … from public, anon; grant … to authenticated`. A
  rollback comment like the other migrations. Apply with `pnpm exec supabase migration up`, then
  `pnpm db:types`.
- [ ] **Step 4: Implement** the repository methods (JSON from the existing mappers, extended with
  `recurrence` via `formatRule`, `recurring_event_id` and `original_start_*`; every query scoped with
  `.eq("owner_id", ownerId)`), and the port.
- [ ] **Step 5: Run** `pnpm test:integration` — PASS; `pnpm check` clean.
- [ ] **Step 6: Commit** `feat(db): apply_series_edit writes a series edit in one transaction`

---

### Task 5: Edit use cases take a scope

**Files:**
- Modify: `src/modules/events/domain/edit.ts` (`ScopeSchema`; `scope` on `UpdateInputSchema` and
  `DeleteInputSchema`; the `series` Undo kind)
- Modify: `src/modules/events/application/edit-events.ts`
- Modify: `src/modules/events/domain/calendar.ts` (`firstOfSeries` on `CalendarItem`)
- Modify: `tests/unit/application/fakes.ts` (the fake repository implements Task 4's methods by
  applying writes to its in-memory rows)
- Test: `tests/unit/application/edit-events.test.ts`, `tests/unit/domain/calendar.test.ts`,
  `tests/unit/domain/edit.test.ts`

**Interfaces:**
- Consumes: Tasks 2–4.
- Produces:
  - `ScopeSchema = z.enum(["this", "following", "all"])`; inputs `{ target, patch, scope? }` and
    `{ target, scope? }`.
  - `Undo` gains `{ kind: "series"; writes: SeriesWrite[] }`, validated by a stored-shape schema (no
    edit limits, as the other Undo kinds) with `.strict()` objects.
  - `CalendarItem.firstOfSeries: boolean` — true for the occurrence (or exception) at the series'
    start; false for one-offs and due items.

- [ ] **Step 1: Write the failing tests**
  - `"scope this keeps 3c's exception path"` (existing tests pass unchanged with no scope).
  - `"scope all on an occurrence plans, applies and returns a series Undo"` (assert the fake's rows
    and that `undoEdit` with the returned Undo restores them).
  - `"scope all on an exception target finds its series"` (`target: { kind: "event", id: <exception> }`).
  - `"following on the first occurrence is saved as all"`.
  - `"a timing kind change with scope this is refused; with all it saves"`.
  - `"scope on a one-off is ignored"`.
  - `"a forged originalStart is refused"` (as 3c).
  - `"a series Undo naming another user's row is refused before any write"` (`requireOwned` on every
    update and delete id).
  - Calendar: `"firstOfSeries is true only on the series' first occurrence and its exception"`.
- [ ] **Step 2: Run** `pnpm vitest run tests/unit/application tests/unit/domain` — FAIL.
- [ ] **Step 3: Implement.** `updateEvent`/`deleteEvent`: for `"following" | "all"` on a repeating
  target, resolve the series (the occurrence's `seriesId`, or the exception's `recurringEventId` and
  `originalStart`), verify the occurrence as `resolveTarget` does, map `"following"` on the first
  occurrence to `"all"`, build `fields` with `toFields` from the chosen occurrence's timing, load
  exceptions, `planSeriesEdit`, `invertWrites` (with `importIdsOf` for the deleted ids), then
  `applySeriesWrites`. `undoEdit` `series`: `requireOwned` every update/delete id, then apply.
- [ ] **Step 4: Run** — PASS; `pnpm check` clean.
- [ ] **Step 5: Commit** `feat(events): edits and deletes take a scope; series Undo`

---

### Task 6: The scope dialog in the editor (card and Delete)

**Files:**
- Create: `src/components/ui/alert-dialog.tsx` (the shadcn wrapper over `radix-ui`'s AlertDialog, in
  the style of `dropdown-menu.tsx`)
- Create: `src/components/editor/scope-dialog.tsx`
- Modify: `src/components/editor/pending.ts`, `src/components/editor/editor-provider.tsx`,
  `src/components/editor/event-form.tsx` (All day enabled on repeating events; remove "Change all
  events in 3d")
- Test: `tests/component/scope-dialog.test.tsx`, `tests/component/editor-provider.test.tsx`,
  `tests/unit/editor-pending.test.ts`

**Interfaces:**
- Consumes: `Scope` (Task 2), the action inputs (Task 5), `firstOfSeries` (Task 5).
- Produces:
  - `ScopeDialog({ ask, onChoose, onCancel }: { ask: { kind: "change" | "delete"; first: boolean;
    seriesOnly: boolean } | null; onChoose(scope: Scope): void; onCancel(): void })` — open while
    `ask` is set. Choices: all three, minus "This and following events" when `first`, minus "This
    event" when `seriesOnly`. Escape and Cancel call `onCancel`. Focus starts on the first choice.
  - `Save` (pending.ts): `update` and `delete` get `scope?: Scope` and `text?: string`; every save may be
    `held?: true` (in the overlay, not sent). `SaveEvent` gains `{ type: "hold"; save: Save }` (like
    `start`, held) and `{ type: "unhold"; id: number }` (removes it).
  - `keyOf(save)`: for a repeating item, `series:<seriesId>` (the second part of its `event:<seriesId>:
    <originalStart>` key), so every save and Undo of one series is queued and staled together.
  - `Editor.reschedule(item, timing, text: (scope: Scope) => string)` (was `text: string`).

- [ ] **Step 1: Write the failing tests**
  - Dialog: `"offers three choices; the first occurrence hides This and following; a series-only
    change hides This event"`; `"Escape cancels"`; `"focus starts on the first choice and stays in
    the dialog"`.
  - Pending: `"a held save shows in the overlay and unhold removes it"`; `"saves of two occurrences
    of one series share a key"`.
  - Provider: `"closing a changed occurrence's card asks; This and following sends scope following
    with the toast This and following events updated"`; `"Cancel keeps the card open with its
    changes and sends nothing"`; `"a one-off's card saves without asking"`; `"Delete on an occurrence
    asks Delete repeating event; All events sends scope all; the toast reads All events deleted"`;
    `"while the dialog is open, Escape on the card, a route change or opening another event asks
    nothing more and saves nothing"` (Review Focus 4); `"All day on an occurrence offers only This
    and following and All events"`.
- [ ] **Step 2: Run** `pnpm vitest run tests/component tests/unit/editor-pending.test.ts` — FAIL.
- [ ] **Step 3: Implement.** The provider keeps one pending question (`ask` plus what a choice does).
  While it is set, `closeAndSave`, `close`, `remove` and `reschedule` return without acting. A choice
  closes the card (focus to the opener) and starts the save with `scope` and the copy's text; Cancel
  clears the question only. `ScopeDialog` renders inside the provider, next to `Toast`.
- [ ] **Step 4: Run** — PASS; `pnpm check` clean.
- [ ] **Step 5: Commit** `feat(editor): ask This event, This and following or All events`

---

### Task 7: Drag and resize ask too

**Files:**
- Modify: `src/components/calendar/drag-copy.ts` (`dropText(drop, zone, timeFormat, scope: Scope =
  "this")`)
- Modify: `src/components/calendar/event-block.tsx` (the drop passes `(scope) => dropText(…, scope)`)
- Modify: `src/components/editor/editor-provider.tsx` (`reschedule` on a repeating item holds the
  save and asks)
- Test: `tests/unit/drag-copy.test.ts`, `tests/component/drag-move.test.tsx`

**Interfaces:**
- Consumes: Task 6 (`hold`/`unhold`, `reschedule`'s text function, `ScopeDialog`).

- [ ] **Step 1: Write the failing tests**
  - Copy: every move and resize line of the Copy section, titled and untitled, with the overlap suffix.
  - `"dropping an occurrence asks; the block stays at its new place until a choice"` (Today).
  - `"All events sends scope all and the toast Moved all Gym events to Thu 2pm"` (Week, to Thursday).
  - `"Cancel slides the block back and sends nothing; a later drag of it saves"` (Review Focus 3).
  - `"a one-off's drop saves at once, as in 3c-2"` (existing tests keep passing).
  - `"resizing an occurrence asks; This and following sends scope following"`.
- [ ] **Step 2: Run** `pnpm vitest run tests/unit/drag-copy.test.ts tests/component/drag-move.test.tsx`
  — FAIL.
- [ ] **Step 3: Implement.** `reschedule` on `item.repeat !== null`: `hold` the update (so
  `withPending` draws it and FLIP slides to it), ask `{ kind: "change", first: item.firstOfSeries,
  seriesOnly: false }`; a choice starts the held save with its scope and `text(scope)` (same id, so
  `start` replaces it); Cancel `unhold`s it.
- [ ] **Step 4: Run** — PASS; `pnpm check` clean.
- [ ] **Step 5: Commit** `feat(calendar): drags and resizes of a repeating event ask the scope`

---

### Task 8: End to end, docs, verification

**Files:**
- Modify: `tests/e2e/drag.spec.ts` (`seed` gains an optional `recurrence`), `tests/e2e/editing.spec.ts`
  (its repeating-event Delete now picks "This event" in the dialog)
- Create: `tests/e2e/repeats.spec.ts`
- Modify: `docs/TESTING.md` (the new spec), `docs/superpowers/specs/2026-12-08-stage-3d-repeats-design.md`
  (amend §5.2 with the plan's monthly/yearly call, marked as amended during the build)

- [ ] **Step 1: Write the E2E tests** (`desktop-chromium`; the dialog also on `mobile-chromium` for the
  card Delete):
  - `"Week: drag Wednesday's Gym to Thursday, All events: next week has Monday and Thursday"` (seed
    weekly `BYDAY=MO,WE`; after the toast, reload `?start=<next Monday>`).
  - `"Today: drag a daily event later with This and following: earlier days keep the old time"`.
  - `"Delete This and following: the chosen and later days are gone, the day before stays"`.
  - `"Cancel puts the block back and a reload shows nothing changed"`.
- [ ] **Step 2: Run** `pnpm test:e2e` — the new tests pass, the existing 77 still pass.
- [ ] **Step 3: Run the full verification:** `pnpm format`, `pnpm check`, `pnpm test:integration`,
  `pnpm test:e2e`, `pnpm build`. All pass.
- [ ] **Step 4: Commit** `test(e2e): repeating events ask the scope; docs`
