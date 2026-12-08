# Stage 3b: Orbit Owns Events Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every Google and Canvas event becomes an Orbit event the first time sync sees it, Google
repeating events arrive as Orbit series with their rules, and sync never changes or brings back an
imported event. The screens look as in 3a.

**Architecture:**
- **Domain:** `events/domain/recurrence.ts` parses, formats and expands the repeat rules of Google's
  Custom dialog, in the series' zone. `integrations/domain/import-plan.ts` decides, purely, what to
  do with each incoming Google or Canvas item (import, record and skip, replace a duplicate).
- **Application:** `integrations/application/import.ts` runs those decisions through two new ports,
  `EventRepository` (Orbit's events) and `ImportRepository` (the "seen" list). Sync calls it
  instead of Stage 2's event upserts and deletes. `getCalendar` expands series for the range.
- **Infrastructure:** one migration (events become Orbit-only, repeats, `imports`, an
  `import_events` SQL function that writes events and their `imports` rows in one transaction);
  Google client pulls series (`singleEvents=false`) and instances.

**Tech Stack:** Next.js 16.4, Supabase (Postgres 17, RLS), Zod 4, Vitest 4, Playwright. No new
dependency.

**Spec:** `docs/superpowers/specs/2026-12-07-stage-3b-orbit-calendar-design.md` (approved
2026-12-07), §2 "3b", §5, §6. 3a context: `docs/superpowers/specs/2026-12-07-stage-3-calendar-views-design.md`.

## Global Constraints

**Layers and rules:** `.claude/rules/architecture.md`, `privacy-security.md`, `time.md`. Domain is
pure (no clock, no randomness: ids are made in infrastructure). Components never import
infrastructure.

**Never written to Google or Canvas.** Sync never updates or deletes an event once imported, with
one exception: an unedited Canvas duplicate replaced by its Google copy (spec §5.4).

**Values pinned by the spec**
- Repeat subset: `FREQ` DAILY | WEEKLY | MONTHLY | YEARLY; `INTERVAL` ≥ 1; WEEKLY `BYDAY` days;
  MONTHLY on the start's day or one ordinal weekday (`1`–`4` or `-1`, e.g. `2TU`, `-1FR`); YEARLY on
  the start's month and day; end by `UNTIL` (inclusive) or `COUNT`; `WKST` ignored; anything else
  "unsupported".
- Spring-forward gap: a skipped wall time moves forward by the gap (2:30 → 3:30). Fall-back: the
  first of the two times.
- `COUNT` counts generated occurrences including cancelled ones.
- Duplicate class: same instant range and a shared title word of ≥ 4 letters, case-insensitive,
  after removing bracketed text (`[CS3200.MERGED.202710]`). The Google copy is kept.
- An occurrence change from Google is imported when its `updated` ≤ the series' `imported_at`.
- Google sync window unchanged: 56 days back, 182 ahead.

**Copy** (verbatim)
- Panel "From": "Google Calendar · <calendar name>", "Canvas". The 3a lock line ("Set by … Change it
  there.") is removed.
- Window notes: "Google Calendar events before <date> weren't brought in." / "Google Calendar
  events past <date> haven't been brought in yet." *(The "before" wording is a plan call.)*
- Connections, Google "can't": "Change or delete anything in Google Calendar" (replaces "Change or
  delete your events").

**Local database:** never run `pnpm db:reset`; it deletes the developer's local account and Google
connection. Apply migrations with `pnpm exec supabase migration up`.

**Privacy:** `imports` holds ids and calendar names only. Logs carry user id, event id and error
codes, never titles, notes, locations.

## Review Focus

1. **Re-sync idempotence:** the same Google page delivered twice (a token reset, a 410, two
   overlapping syncs) imports nothing the second time. Test in Task 6 and Task 7 (integration:
   unique `imports` key rejects a second insert inside `import_events`).
2. **A deleted imported event stays deleted** after a window re-pull. Test in Task 7.
3. **A series in a zone other than the viewer's** (a 9:00 New York class viewed from a Chicago
   profile) expands at 9:00 New York, shown at 8:00. Test in Task 2.
4. **A Google `UNTIL` written as a date on a timed series** (`UNTIL=20261231`) ends after the last
   occurrence on that local day. Test in Task 1.
5. **A Canvas event arriving before its Google class** is replaced when the Google series arrives,
   unless edited. Test in Task 6.

---

### Task 1: Repeat rules (parse and format)

**Files:**
- Create: `src/modules/events/domain/recurrence.ts`
- Modify: `src/modules/events/domain/index.ts` (export it)
- Test: `tests/unit/domain/recurrence.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type Weekday = "MO" | "TU" | "WE" | "TH" | "FR" | "SA" | "SU";
  export type RuleEnd =
    | { kind: "never" }
    | { kind: "until"; until: Instant | LocalDate } // inclusive
    | { kind: "count"; count: number };
  export type RepeatRule =
    | { freq: "daily"; interval: number; end: RuleEnd }
    | { freq: "weekly"; interval: number; days: Weekday[]; end: RuleEnd }
    | { freq: "monthly"; interval: number; on: { kind: "day" } | { kind: "weekday"; nth: 1 | 2 | 3 | 4 | -1; day: Weekday }; end: RuleEnd }
    | { freq: "yearly"; interval: number; end: RuleEnd };
  export const RepeatRuleSchema: z.ZodType<RepeatRule>;
  export function parseRule(line: string, start: EventTiming): RepeatRule | "unsupported";
  export function formatRule(rule: RepeatRule): string; // "RRULE:FREQ=WEEKLY;BYDAY=MO,WE"
  export function parseDateList(line: string, seriesZone: TimeZoneId): (Instant | LocalDate)[] | null; // EXDATE/RDATE
  ```
  `parseRule` takes the series start so it can default WEEKLY `days` to the start's weekday and turn
  a date-form `UNTIL` on a timed series into the end of that local day in the series' zone.

- [ ] **Step 1: Write the failing tests** (`describe("parseRule")`, `describe("formatRule")`,
  `describe("parseDateList")`):
  - `"RRULE:FREQ=WEEKLY;BYDAY=MO,WE"` → `{ freq: "weekly", interval: 1, days: ["MO","WE"], end: never }`
  - `"RRULE:FREQ=WEEKLY"` on a Tuesday start → `days: ["TU"]`
  - `"RRULE:FREQ=MONTHLY;BYDAY=-1FR"` → `on: { kind: "weekday", nth: -1, day: "FR" }`; `BYDAY=2TU` → nth 2
  - `"RRULE:FREQ=DAILY;INTERVAL=2;COUNT=10"` → interval 2, `end: count 10`
  - timed start, `UNTIL=20261231T045959Z` → until instant `2026-12-31T04:59:59Z`
  - timed start in New York, `UNTIL=20261231` → until `2027-01-01T04:59:59Z` (local
    `2026-12-31T23:59:59` in `America/New_York`)
  - all-day start, `UNTIL=20261231` → until date `2026-12-31`
  - `WKST=SU` accepted and ignored
  - unsupported: `FREQ=HOURLY`, `BYSETPOS=1`, `BYMONTHDAY=1,15`, `BYDAY=1MO,3MO`, `BYDAY=5TU`,
    a MONTHLY `BYDAY=MO,TU`, both `COUNT` and `UNTIL`, `INTERVAL=0`, garbage
  - round trip: for each supported example, `parseRule(formatRule(rule), start)` equals `rule`
  - `parseDateList("EXDATE;TZID=America/New_York:20261215T091500,20261222T091500", ny)` → the two
    instants (`2026-12-15T14:15:00Z`, `2026-12-22T14:15:00Z`); `"EXDATE;VALUE=DATE:20261225"` →
    `["2026-12-25"]`; `"EXDATE:20261215T141500Z"` → UTC instant; malformed → `null`
- [ ] **Step 2: Run** `pnpm vitest run --project unit tests/unit/domain/recurrence.test.ts`.
  Expected: FAIL (module not found).
- [ ] **Step 3: Implement** the four exports in `recurrence.ts`. Local wall time to instant uses
  `localMidnightInstant`/`zoneOffsetMs` from `@/modules/shared/domain`.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(events): repeat rules: parse and format Google's Custom subset`.

### Task 2: Expanding a series

**Files:**
- Modify: `src/modules/events/domain/recurrence.ts`
- Test: `tests/unit/domain/recurrence.test.ts` (`describe("occurrences")`)

**Interfaces:**
- Consumes: `RepeatRule` (Task 1), `EventTiming`, `eventInstantRange` (`event.ts`).
- Produces:
  ```ts
  export interface Occurrence {
    /** The occurrence's start as the rule generated it: an Instant (timed) or LocalDate (all-day). */
    originalStart: Instant | LocalDate;
    timing: EventTiming; // same duration as the series' first occurrence
  }
  /** Occurrences overlapping `range`, in start order, generated in the series' zone. */
  export function occurrences(
    series: { timing: EventTiming; rule: RepeatRule },
    range: InstantRange,
    viewerZone: TimeZoneId,
  ): Occurrence[];
  ```
  Exceptions are applied by the caller (Task 8); `COUNT` is counted here over generated
  occurrences, so cancelled ones still count (spec §5.2).

- [ ] **Step 1: Write the failing tests** (all zones IANA; fixed instants, no clock):
  - weekly MO,WE 9:00–10:15 New York from Mon 2026-11-02: in Nov 2–15 → 4 occurrences
  - **spring-forward:** weekly Sun 9:00 New York across 2027-03-14 → each at 9:00 local
    (`13:00Z` after, `14:00Z` before); a daily 2:30am series on 2027-03-14 → 3:30am that day
  - **fall-back:** daily 1:30am New York on 2026-11-01 → the first 1:30 (`05:30Z`)
  - viewer zone differs: a 9:00 New York weekly series, range a Chicago day → occurrence at
    `14:00Z` (shown 8:00 in Chicago)
  - monthly on the 31st from Jan 31 → Jan, Mar, May, Jul, Aug, Oct, Dec (no Feb, Apr, Jun, Sep, Nov)
  - monthly `-1FR` → last Fridays; `2TU` → second Tuesdays
  - yearly Feb 29 2028 → 2028, 2032 (not 2029–2031)
  - `COUNT=3` → exactly 3, even for a range starting after the second
  - `UNTIL` inclusive: an occurrence starting exactly at `until` is included
  - daily `INTERVAL=2` across a month end and the year end (Dec 30 → Jan 1 → Jan 3)
  - all-day weekly series → `all_day` timings with the same span (a 2-day all-day keeps 2 days)
  - an occurrence starting before `range.start` but ending inside it is included (half-open)
- [ ] **Step 2: Run** the test file. Expected: the new tests FAIL.
- [ ] **Step 3: Implement** `occurrences`: step local dates from the series' first local date by
  the rule, build each start from the local date plus the start's wall time in the series' zone
  (`timing.timeZone`; all-day series use dates only), keep the series' duration, stop at the end
  or once a start is at or past `range.end`.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(events): expand repeat rules in the series' zone`.

### Task 3: Migration — Orbit-only events, repeats, imports

**Files:**
- Create: `supabase/migrations/20261208000000_orbit_owns_events.sql`
- Modify: `src/infrastructure/db/database.types.ts` (`pnpm db:types`)
- Test: `tests/integration/orbit-events.test.ts` (new)

**Interfaces:**
- Produces (Postgres):
  - `events`: drops `source`, `calendar_source_id`, `external_id`, `ical_uid`, `etag`, constraint
    `events_source_consistent`, unique `(owner_id, calendar_source_id, external_id)`, index
    `events_calendar_source`. Adds `recurrence text`, `recurring_event_id uuid`,
    `original_start_at timestamptz`, `original_start_date date`,
    `area_set_by_user boolean not null default false`, `unique (owner_id, id)`, the checks and
    FK of spec §5.1 (same-owner, `on delete cascade`), unique
    `(recurring_event_id, original_start_at)` and `(recurring_event_id, original_start_date)`.
  - `imports (id uuid pk, owner_id, provider text check in ('google','canvas'),
    calendar_external_id text, calendar_source_id uuid null, calendar_name text not null,
    external_id text, ical_uid text null, event_id uuid null, imported_at timestamptz not null
    default now())`; unique `(owner_id, provider, calendar_external_id, external_id)`; index
    `(owner_id, ical_uid)`; same-owner FKs `event_id → events on delete set null (event_id)` and
    `calendar_source_id → calendar_sources on delete set null (calendar_source_id)`.
  - `import_events(p_events jsonb, p_imports jsonb, p_replace uuid[]) returns integer`,
    `security invoker`, `set search_path = ''`: in one transaction, deletes `p_replace` events of
    the caller that are unedited (`updated_at = created_at`) after nulling their `imports.event_id`,
    inserts `p_events` (series before exceptions, ids given), inserts `p_imports`
    (`on conflict do nothing`); returns events inserted.
  - Data step, before the column drops: `delete from public.events where source <> 'orbit'`;
    `update public.calendar_sources set sync_token = null, etag = null, window_pulled_at = null`.
  - RLS on `imports` with the four standard policies; grants as Stage 2 (revoke from anon;
    authenticated gets select, insert, delete, and update of `event_id`, `calendar_source_id`,
    `calendar_name` only). `execute` on `import_events` to authenticated only.
  - Rollback comment at the top, as in Stage 2's migration.

- [ ] **Step 1: Write the failing integration tests:**
  - `an Orbit series with recurrence and an exception row can be stored and read back`
  - `deleting the user deletes their imports rows`
  - `imports: owner B can't read, insert for, update or delete owner A's rows` (two users, as
    `connections-rls.test.ts`)
  - `an exception must point at a same-owner series` (B's exception → A's series rejected)
  - `a row can't have both recurrence and recurring_event_id`
  - `deleting a series deletes its exceptions`; `deleting an event keeps its imports row with
    event_id null`
  - `import_events writes events and imports together; a duplicate imports key inserts no event`
    (second call with the same key → returns 0, event count unchanged)
  - `import_events won't replace an edited event` (`updated_at > created_at` row survives)
- [ ] **Step 2: Run** `pnpm test:integration`. Expected: new tests FAIL.
- [ ] **Step 3: Write the migration**, then `pnpm exec supabase migration up && pnpm db:types`.
  Check the data step on the developer's local data:
  `docker exec supabase_db_orbit psql -U postgres -Atc "select count(*) from events; select count(*) from calendar_sources where sync_token is not null"`
  → `0` and `0`.
- [ ] **Step 4: Run** `pnpm test:integration`. Expected: new tests PASS; Stage 2 tests that use
  synced event columns FAIL (fixed in Task 7, listed in its Files).
- [ ] **Step 5: Commit** `feat(db): events become Orbit's own: repeats, imports, import_events`.

### Task 4: Event and import repositories

**Files:**
- Create: `src/infrastructure/db/event-repository.ts`, `src/infrastructure/db/import-repository.ts`
- Modify: `src/modules/integrations/application/ports.ts` (new ports; `IntegrationDeps` gains
  `events`, `imports`), `src/infrastructure/db/synced-item-repository.ts` (drop event methods),
  `src/infrastructure/db/mappers.ts`, the composition roots that build `IntegrationDeps`
  (`src/app/(app)/deps.ts` or wherever `SyncedItemRepository` is constructed — grep `new
  SupabaseSyncedItemRepository`)
- Create: `src/modules/events/domain/stored-event.ts`
- Test: `tests/integration/orbit-events.test.ts` (repository cases)

**Interfaces:**
- Produces (domain, `stored-event.ts`):
  ```ts
  export interface StoredEvent {           // replaces integrations' StoredEvent
    id: EventId; timing: EventTiming; title: string; notes: string | null; location: string | null;
    busy: boolean; cancelled: boolean; lifeAreaId: LifeAreaId | null; areaSetByUser: boolean;
    rule: RepeatRule | null;               // series only
    recurringEventId: EventId | null;      // exceptions only
    originalStart: Instant | LocalDate | null;
    createdAt: Instant; updatedAt: Instant;
  }
  export interface EventOrigin { provider: "google" | "canvas"; calendarName: string; calendarSourceId: CalendarSourceId | null }
  export type NewEvent = Omit<StoredEvent, "createdAt" | "updatedAt">; // id made by infrastructure
  ```
- Produces (ports):
  ```ts
  export interface EventRepository {
    /** One-offs and exceptions whose own timing overlaps `range`; series that can reach it; and
     *  every exception key (series id + original start) of those series. With each, its origin. */
    listRange(ownerId: UserId, range: InstantRange): Promise<{
      events: (StoredEvent & { origin: EventOrigin | null })[];
      series: (StoredEvent & { origin: EventOrigin | null })[];
      exceptionKeys: { recurringEventId: EventId; originalStart: Instant | LocalDate }[];
    }>;
    listAll(ownerId: UserId): Promise<StoredEvent[]>;
    /** Imported events of a calendar whose area the developer hasn't set. */
    listAutoArea(ownerId: UserId, calendarSourceId: CalendarSourceId): Promise<Pick<StoredEvent, "id" | "title" | "lifeAreaId">[]>;
    setAreas(ownerId: UserId, updates: { id: EventId; lifeAreaId: LifeAreaId | null }[]): Promise<void>;
    newId(): EventId; // crypto.randomUUID, so exceptions can reference a series in one batch
  }
  export interface ImportKey { provider: "google" | "canvas"; calendarExternalId: string; externalId: string }
  export interface ImportRecord extends ImportKey { eventId: EventId | null; importedAt: Instant; icalUid: string | null }
  export interface ImportWrite extends ImportKey { icalUid: string | null; calendarSourceId: CalendarSourceId; calendarName: string; eventId: EventId | null }
  export interface ImportRepository {
    /** The records among `externalIds` for one calendar. */
    seen(ownerId: UserId, calendar: Pick<ImportKey, "provider" | "calendarExternalId">, externalIds: string[]): Promise<Map<string, ImportRecord>>;
    /** iCalUIDs already imported from any other calendar of the owner. */
    seenIcalUids(ownerId: UserId, icalUids: string[], exceptCalendarExternalId: string): Promise<Set<string>>;
    /** `import_events` in one transaction. Returns events inserted. */
    commit(ownerId: UserId, batch: { events: NewEvent[]; imports: ImportWrite[]; replace: EventId[] }): Promise<number>;
    listAll(ownerId: UserId): Promise<ImportRecord[]>;
  }
  ```
  `SyncedItemRepository` keeps only `upsertTasks`, `deleteUpcomingMissing` (tasks only),
  `deleteBySource` (tasks only), `listRange`/`listAll` returning tasks only.

- [ ] **Step 1: Write the failing integration tests:**
  - `listRange returns a one-off in range, a series that started before it, and the series'
    exception keys even when the exception moved out of range`
  - `listRange gives an imported event its origin (provider and calendar name), null for Orbit-made`
  - `listAutoArea skips events with area_set_by_user`
  - `commit then seen finds the key with its event id; after deleting the event, seen still finds
    it with eventId null`
  - `seenIcalUids ignores the calendar being imported`
  - owner B gets nothing from any of these for owner A
- [ ] **Step 2: Run** `pnpm test:integration`. Expected: FAIL.
- [ ] **Step 3: Implement** both repositories (rows ↔ domain in `mappers.ts`; `rule` via
  `parseRule`/`formatRule`, a stored rule that no longer parses throws `DomainError("internal")`).
  Wire them into `IntegrationDeps`.
- [ ] **Step 4: Run** `pnpm test:integration && pnpm typecheck`. Expected: repository tests PASS;
  typecheck errors only in `sync.ts`, `connect.ts`, `views.ts`, `account-use-cases.ts` (Tasks 7–8).
- [ ] **Step 5: Commit** `feat(events): event and import repositories`.

### Task 5: Google client and mapping for series

**Files:**
- Modify: `src/infrastructure/google/google-calendar-client.ts` (`singleEvents` → `"false"`; new
  `listInstances`), `src/modules/integrations/application/ports.ts` (`GoogleCalendarClient`),
  `src/modules/integrations/domain/google-mapping.ts`
- Test: `tests/unit/domain/google-mapping.test.ts`, `tests/unit/infrastructure/google-calendar-client.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type GoogleItem =
    | { kind: "one_off"; externalId: string; icalUid: string | null; draft: ImportedEventDraft }
    | { kind: "series"; externalId: string; icalUid: string | null; draft: ImportedEventDraft; recurrence: string[] }
    | { kind: "occurrence"; externalId: string; seriesExternalId: string; originalStart: Instant | LocalDate; updated: Instant | null; draft: ImportedEventDraft | null /* null = cancelled */ }
    | { kind: "declined"; externalId: string }
    | { kind: "cancelled"; externalId: string }
    | { kind: "skip" };
  export function mapGoogleItem(raw: unknown, calendarZone: TimeZoneId): GoogleItem;
  // ImportedEventDraft (synced-items.ts, replaces SyncedEventDraft for events):
  // { timing: EventTiming; title: string; notes: string | null; location: string | null; busy: boolean }
  listInstances(accessToken: string, calendarId: string, eventId: string, window: { timeMin: Instant; timeMax: Instant }): Promise<unknown[]>;
  ```
  `mapGoogleEvent` is replaced by `mapGoogleItem`; title, busy, timing and skip rules are kept
  ("Busy" for an empty title, 500-char cap, `workingLocation`/`birthday` skipped, zero-length end
  fixed).

- [ ] **Step 1: Write the failing tests:** a master with `recurrence: ["RRULE:…","EXDATE;…"]` →
  `series` with both lines; an item with `recurringEventId` + `originalStartTime.dateTime` →
  `occurrence` with that instant and `updated`; same with `status: "cancelled"` → `draft: null`;
  attendee `self` `declined` → `declined`; a `status: "cancelled"` item without `recurringEventId`
  → `cancelled`; plain event → `one_off`; client test: the list URL has `singleEvents=false`, and
  `listInstances` calls `/calendars/<id>/events/<eventId>/instances` with `timeMin`/`timeMax` and
  pages through `nextPageToken`.
- [ ] **Step 2: Run** the two files. Expected: FAIL.
- [ ] **Step 3: Implement.** Add `recurrence`, `recurringEventId`, `originalStartTime`, `updated` to
  the Zod schema.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(google): pull series with their rules, and instances`.

### Task 6: Import decisions (pure)

**Files:**
- Create: `src/modules/integrations/domain/import-plan.ts`
- Test: `tests/unit/domain/import-plan.test.ts`

**Interfaces:**
- Consumes: `GoogleItem` (Task 5), `RepeatRule`/`parseRule`/`parseDateList`/`occurrences`
  (Tasks 1–2), `resolveAreaId` (`integrations/domain/areas.ts`), `ImportRecord` (Task 4).
- Produces:
  ```ts
  export type ImportStep =
    | { kind: "create"; key: string; event: Omit<NewEvent, "id">; seriesKey?: string } // exception → its series' key
    | { kind: "record"; key: string }                 // seen, no event
    | { kind: "instances"; seriesExternalId: string } // unsupported rule: fetch and import as one-offs
    | { kind: "replace"; eventId: EventId }           // unedited Canvas duplicate
    | { kind: "wait"; key: string };                  // occurrence whose series isn't imported yet: not recorded
  export function planGoogleImport(input: {
    items: GoogleItem[]; seen: Map<string, ImportRecord>; seenIcalUids: Set<string>;
    seriesImportedAt: Map<string, { eventId: EventId | null; importedAt: Instant }>; // by series external id
    canvasCandidates: { id: EventId; title: string; range: InstantRange; edited: boolean }[]; // Canvas-imported events in the window
    calendar: { name: string; defaultLifeAreaId: LifeAreaId | null; zone: TimeZoneId };
    areas: LifeArea[]; viewerZone: TimeZoneId; now: Instant;
  }): ImportStep[];
  export function planCanvasImport(input: {
    items: { externalId: string; draft: ImportedEventDraft }[]; seen: Map<string, ImportRecord>;
    existing: { title: string; range: InstantRange }[]; // Orbit events and series occurrences around the items
    calendar: …same; areas: LifeArea[]; viewerZone: TimeZoneId;
  }): ImportStep[];
  export function isDuplicateClass(a: { title: string; range: InstantRange }, b: { title: string; range: InstantRange }): boolean;
  ```
  Masters are planned before occurrences of the same batch; an occurrence of a series created in
  this batch uses `seriesKey`, with `importedAt = now`.

- [ ] **Step 1: Write the failing tests** (one `it` each, names as listed):
  - `an unseen one-off is created with the calendar's default area, or the title's`
  - `a seen id is skipped without a step` (Review Focus 1)
  - `a series with a supported rule is created; each EXDATE becomes a cancelled exception; each
    RDATE a one-off`
  - `a series with an unsupported rule asks for instances and is not recorded`
  - `an occurrence changed before the series was imported becomes an exception, even arriving later`
  - `an occurrence changed after the import is recorded and skipped; one without updated too`
  - `an occurrence of a series not imported yet waits (not recorded)`
  - `a cancelled item with no imported series is recorded and skipped`
  - `a declined invite gives no step (not recorded)`
  - `an iCalUID already imported from another calendar is recorded and skipped`
  - `a Canvas event matching an event or series occurrence is recorded with no event`
  - `a Google event matching an unedited Canvas event replaces it; an edited one is kept beside it`
    (Review Focus 5)
  - `isDuplicateClass: "Databases" vs "CS3200 Intro to Databases Sec 03 [CS3200.MERGED.202710]"
    at the same range → true; different end → false; only "Sec"/"Intro" or bracket words shared → false`
- [ ] **Step 2: Run** the file. Expected: FAIL.
- [ ] **Step 3: Implement** the three functions.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(integrations): decide what each synced item imports`.

### Task 7: Import in sync, and calendars that stop syncing

**Files:**
- Create: `src/modules/integrations/application/import.ts`
- Modify: `src/modules/integrations/application/sync.ts` (`syncGoogleSource`, `syncCanvas`,
  `retireSource`), `src/modules/integrations/application/connect.ts` (`setCalendarChoices`:
  untick no longer deletes events; a changed default area re-applies), `src/modules/integrations/domain/synced-items.ts`
- Modify tests: `tests/unit/application/sync.test.ts`, `tests/unit/application/connect.test.ts`,
  `tests/unit/application/integrations-fakes.ts` (fake `EventRepository`, `ImportRepository`),
  `tests/integration/integrations-repositories.test.ts` (drop synced-event cases)

**Interfaces:**
- Consumes: Tasks 4–6.
- Produces:
  ```ts
  export async function importGoogle(ownerId: UserId, source: CalendarSource, rawItems: unknown[], ctx: ImportContext): Promise<number>;
  export async function importCanvas(ownerId: UserId, source: CalendarSource, drafts: { externalId: string; draft: ImportedEventDraft }[], ctx: ImportContext): Promise<number>;
  // ImportContext = { deps: Pick<IntegrationDeps, "events" | "imports" | "google" | "areas">; accessToken?: string; window: { timeMin: Instant; timeMax: Instant }; viewerZone: TimeZoneId; now: Instant }
  ```
  `instances` steps call `deps.google.listInstances` and run the results through
  `planGoogleImport` as one-offs. Each call to `imports.commit` covers one calendar's batch.

- [ ] **Step 1: Write the failing tests** (fakes):
  - `a window pull imports a series once; the same page again imports nothing` (Review Focus 1)
  - `an event deleted after import is not brought back by a window re-pull` (Review Focus 2)
  - `an event missing from the next pull stays` (no delete of events on window pulls)
  - `an unsupported rule's instances are imported, and the next pull adds the newly reached ones`
  - `Canvas: the fixture's event is imported once; a changed title on the next fetch changes
    nothing; its due items still sync as Stage 2`
  - `unticking a calendar keeps its events and deletes its Canvas due items`
  - `retiring a calendar deleted at Google keeps its events`
  - `changing a calendar's default area re-applies it to its events whose area wasn't set by the
    developer` (fake `listAutoArea` + `setAreas` called with the new area ids)
- [ ] **Step 2: Run** `pnpm vitest run --project unit tests/unit/application`. Expected: FAIL.
- [ ] **Step 3: Implement** `import.ts`; replace the event branches of `syncGoogleSource` and
  `syncCanvas` with it; remove `cancelEvents`, `deleteEventsMissingInRange` and the events half of
  `deleteBySource` from callers; in `setCalendarChoices`, when `defaultLifeAreaId` changes, map
  `listAutoArea` through `resolveAreaId` and call `setAreas`.
- [ ] **Step 4: Run** `pnpm test && pnpm test:integration`. Expected: PASS except the read path
  (Task 8).
- [ ] **Step 5: Commit** `feat(sync): import new events only; deletions and edits stick`.

### Task 8: Reading the calendar, panel, export

**Files:**
- Modify: `src/modules/events/domain/calendar.ts` (`buildCalendar` input: `events`, `series`,
  `exceptionKeys` from `EventRepository.listRange`; items get `origin`), `src/modules/integrations/application/views.ts`
  (`getCalendar` uses `deps.events`), `src/components/calendar/event-panel.tsx` (origin line, lock
  line removed), `src/components/calendar/window-notes.tsx` (copy),
  `src/components/settings/connections-panel.tsx` (Google "can't" copy),
  `src/modules/profile/application/account-use-cases.ts` (`AccountExport.events: StoredEvent[]`,
  new `imports: ImportRecord[]`)
- Modify tests: `tests/unit/domain/calendar.test.ts`, `tests/unit/application/views.test.ts`,
  `tests/component/today.test.tsx`, `tests/component/week.test.tsx`,
  `tests/component/calendar-blocks.test.tsx`, `tests/unit/application/account.test.ts`

**Interfaces:**
- Consumes: `occurrences` (Task 2), `EventRepository.listRange` (Task 4).
- Produces: `CalendarItem` loses `source: "google" | "canvas"` and `sourceName`; gains
  `origin: { provider: "google" | "canvas"; calendarName: string } | null`. `sourceColor` is the
  origin calendar's color while `origin.calendarSourceId` still names a source, else null. An
  occurrence's `key` is `event:<seriesId>:<originalStart>`. Due items keep `source: "canvas"`
  semantics through `origin: { provider: "canvas", calendarName: "Canvas" }`.

- [ ] **Step 1: Write the failing tests:**
  - `a weekly series shows on each matching day of the range with key event:<id>:<start>`
  - `a cancelled exception removes its occurrence; a moved one shows at its new time, also when
    moved in from outside the range`
  - `an exception key of a series suppresses the occurrence even if the exception moved away`
  - `getCalendar expands with the profile zone and returns origin for imported events`
  - component: `the panel says "From Google Calendar · Personal" and has no "Change it there"`;
    `"Canvas" for a Canvas event`; no origin line for an Orbit-made event
  - `the window note past the window reads "Google Calendar events past Jun 7 haven't been brought in yet."`
  - `export includes imports and Orbit events with their rule`
- [ ] **Step 2: Run** `pnpm test`. Expected: FAIL.
- [ ] **Step 3: Implement.** 3a's event dedupe by iCalUID and the `included` filter for events are
  removed from `buildCalendar` (imports decide now); tasks keep them.
- [ ] **Step 4: Run** `pnpm check && pnpm test:integration`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(calendar): read Orbit's events and expand series`.

### Task 9: E2E, docs, verification

**Files:**
- Modify: `tests/e2e/connections.spec.ts` (`disconnecting Canvas removes its items` →
  `disconnecting Canvas keeps its event and removes its due items`), `tests/e2e/calendar.spec.ts`
  if any assertion used the lock line, `docs/ARCHITECTURE.md` (events are Orbit's; imports;
  recurrence)
- Modify: the Canvas fixture server only if a second, changed feed is needed for the next test

- [ ] **Step 1: Write the E2E tests:**
  - `disconnecting Canvas keeps its event and removes its due items`
  - `a second sync with the Canvas fixture changed doesn't change the imported event`
- [ ] **Step 2: Run** `pnpm test:e2e`. Expected: PASS after fixes.
- [ ] **Step 3: Update** `docs/ARCHITECTURE.md`.
- [ ] **Step 4: Final verification.** Run: `pnpm check && pnpm test:integration
  && pnpm test:e2e && pnpm build`. Expected: all pass. `grep -rn "cancelEvents\|deleteEventsMissingInRange\|SyncedEventDraft" src tests` returns nothing.
- [ ] **Step 5: Commit** `test(e2e): imported events stay; docs for Orbit-owned events`.

**Manual check for the developer (after Task 9):** sync with Google and Canvas connected, compare
Week with the 3a look, find a repeating class (it should still repeat past the 26-week window),
check the duplicate CS3200/Databases now shows once, disconnect and reconnect Canvas and see
nothing doubled.
