# Stage 3b–3d: Orbit's own calendar (design)

Supersedes the 3b parts of `2026-12-07-stage-3-calendar-views-design.md` (§2 "3b. Editing",
§5.1, §5.4, §5.5 and the 3b-related calls in §8). Everything about 3a stands.

## 1. Intent

The developer wants Orbit to be the only calendar they use. Google Calendar and Canvas are where
events come from, not where they live: "like I just copy from Google, but we can edit here, which
doesn't change anything in Google." Every event in Orbit is Orbit's own from the moment it arrives,
and can be edited, moved, repeated, annotated and deleted freely. Google is never written to.

The developer is a junior CS student who learns from each stage's walkthrough, so decisions are
explained, not just made.

## 2. Goals, non-goals, anti-goals

Three pull requests, each usable on its own, each on its own branch, merged after the developer
approves it:

**3b. Orbit owns events** (this design's detail is for 3b; 3c and 3d are fixed at the level below
and get their own plans)
- Google and Canvas events are imported as Orbit events. After the first import, sync only adds
  events it has never seen. It never changes an imported event, and never brings back one the
  developer deleted. Changes and cancellations made later at Google or Canvas are not reflected
  (the developer accepted this: "ours from the beginning").
- A repeating Google event is imported as an Orbit series with its rule, not as separate
  occurrences. Its changed and cancelled occurrences are imported as exceptions.
- Repeat rules cover what Google's "Custom" repeat dialog can make (§5.2).
- A Canvas class event that duplicates an event already in Orbit is not imported (§5.4).
- The screens look as in 3a. The read-only panel says where an event came from ("From Google
  Calendar · Personal") instead of "Set by Google Calendar".

**3c. Editing** (own plan later)
- Click an event: a pop-up card opens next to it with its fields editable in place; changes save
  together when the card or panel closes; one toast with Undo when it closes.
- The side panel stays: the full view of one event (everything in the pop-up, plus room for long
  notes, the custom repeat settings and where it came from). The pop-up's "Open details" opens it.
  On Today, with no event open, the side column shows "Due from Canvas" as in 3a.
- Click empty space: a new 1-hour event at the half hour under the pointer, card open with the
  title focused. Drag on empty space: a new event over the dragged range.
- Drag a block to move it (across days on Week); drag its bottom edge to resize; 15-minute snaps;
  nothing before 00:00 or past midnight. Toast with Undo after each.
- Fields: title; day and time, or all day; repeat; area; location; meeting link (opens in one
  click from the block and card); notes; busy or free.
- Repeating events can be changed one occurrence at a time ("This event").
- Blocks are focusable; Enter opens the card. Re-plan motion (FLIP, 480ms) as in the Stage 3 spec.

**3d. Repeats** (own plan later)
- The repeat editor: presets (daily, weekly on <day>, monthly on <date>, monthly on <nth weekday>,
  yearly, every weekday) and "Custom…" with every option of §5.2.
- Changing or deleting an occurrence of a series asks: This event / This and following / All events.

**Non-goals**
- Writing anything to Google or Canvas. Showing what changed at Google after import.
- Canvas due items (tasks): they keep Stage 2's sync until Stage 4 makes tasks editable, where the
  same rule applies (imported once, then Orbit's). *(Recorded here so Stage 4 picks it up.)*
- Repeats beyond Google's Custom dialog (several BYDAY ordinals in one month, BYSETPOS, hourly).
- Everything the Stage 3 spec lists as later stages.

**Anti-goals (a failure even if it works)**
- Anything written to Google or Canvas.
- An edit or deletion by the developer undone by a later sync.
- The same Google event imported twice (re-syncs, an invite on two calendars, a token reset).
- A repeating event at the wrong wall-clock time after a daylight-saving change.
- Event titles, notes, locations or links in logs or telemetry.

## 3. Constraints

- Orbit rules: `.claude/rules/architecture.md`, `privacy-security.md`, `time.md`. The domain is
  pure and never reads the clock; instants are UTC with an IANA zone; ranges are half-open;
  recurring events expand in the event's own zone.
- Every new table has an owner, RLS (`to authenticated`, owner predicate, `with check`), two-user
  integration tests, is in the export, and is deleted with the account.
- No new runtime dependency (the recurrence expander is Orbit's own, §4).
- 3a's views and read model stay the interface the screens use; 3b changes what feeds them.

## 4. Approaches (the developer chose all three picks)

**Making synced events Orbit's**
1. **Convert in place. Chosen.** One `events` table, all rows Orbit's. A separate `imports` table
   remembers every Google/Canvas id ever imported or skipped, so sync inserts only unseen ids and
   deletions stick. Google sync pulls series (`singleEvents=false`).
2. Raw mirror of Google's data plus a one-way import step. Rejected: every event stored twice
   (privacy cost) for no gain, since imported events never follow Google again.

**Expanding repeats**
1. **Orbit's own expander for the Custom-dialog subset. Chosen.** Pure, tested domain functions;
   wall-clock-correct across DST by construction.
2. The `rrule` npm package. Rejected: known time-zone bugs, a dependency for logic that must be
   tested heavily anyway.
3. Storing every occurrence ahead: rejected in the Stage 3 spec ("never ends" needs a job).

**Splitting:** 3b (data and import), 3c (editing), 3d (repeat editing), as in §2.

## 5. Design (3b)

### 5.1 Data

The 3b migration:

- **`events` becomes Orbit-only.** Drop `source`, `calendar_source_id`, `external_id`,
  `ical_uid`, `etag` and the checks and unique key that use them. Keep the timing shape,
  `title`, `notes`, `location`, `busy`, `cancelled`, `life_area_id`.
- **Repeats on `events`** (the Stage 3 spec's model, now for every event):
  - `recurrence text`: one RRULE line in the subset of §5.2, parsed and produced only through a
    Zod-checked domain type, never stored from user text unparsed.
  - `recurring_event_id uuid` with `original_start_at timestamptz` / `original_start_date date`
    (matching the series' timing shape) on an exception row; `cancelled = true` for a deleted
    occurrence. Same-owner FK `(owner_id, recurring_event_id) → events (owner_id, id) on delete
    cascade`. A row can't have both `recurrence` and `recurring_event_id`; an exception has exactly
    one `original_start_*`. Unique `(recurring_event_id, original_start_at)` and
    `(recurring_event_id, original_start_date)`.
  - A series' `time_zone` is the zone it expands in (Google's `start.timeZone`, else the
    calendar's zone).
- **New `imports` table**: one row per thing ever brought in or deliberately skipped.
  - `owner_id`, `provider` (`google` | `canvas`), `calendar_external_id` (Google calendar id, or
    the Canvas feed's source id), `external_id` (Google event id, or the iCal UID), `ical_uid`
    (Google's, for the cross-calendar check), `event_id uuid null` (same-owner FK to `events`,
    `on delete set null`), `calendar_name text`, `imported_at`.
  - Unique `(owner_id, provider, calendar_external_id, external_id)`; index
    `(owner_id, ical_uid)`.
  - "Seen" means a row exists. Deleting the event keeps the row (with `event_id` null), so it is
    never imported again. A skipped duplicate gets a row with `event_id` null.
  - It holds ids and the calendar's name only, no event content.
- **Areas are stored at import**: `life_area_id` is set when the event is created, from the
  calendar's default area or the title (the 3a `resolveAreaId` rules). Reads use the stored area;
  3a's read-time guessing for events goes away (tasks keep it until Stage 4).
- **`area_set_by_user boolean not null default false`** on `events`. Changing a calendar's default
  area re-applies the 3a rules to that calendar's imported events whose area the developer hasn't
  set, so the picker keeps re-colouring them as it did in 3a. Editing an area (3c) sets it to true.
- **Existing synced events are re-imported, not converted.** No synced row can have been edited
  (3a is read-only), and the stored rows are single occurrences, which would lose repeat rules.
  The migration deletes `events` rows that came from a sync and clears every calendar source's
  `sync_token`, `etag` and `window_pulled_at`; the next sync imports everything fresh as series.
  Orbit-made events (`source = 'orbit'`, none exist yet) are kept.
- RLS on `imports` with the standard template; `imports` in the export; account deletion cascades.

### 5.2 Repeat rules (pure, `src/modules/events/domain/recurrence.ts`)

The subset is what Google's Custom dialog produces:
- `FREQ` = `DAILY` | `WEEKLY` | `MONTHLY` | `YEARLY`, `INTERVAL` ≥ 1 (default 1).
- `WEEKLY`: `BYDAY` = one or more of `MO`…`SU` (default: the start's weekday).
- `MONTHLY`: either on the start's day of month (no BYDAY), or `BYDAY` = one ordinal weekday
  (`2TU`, `-1FR`).
- `YEARLY`: on the start's month and day.
- End: none, `UNTIL` (timed series: a UTC instant; all-day: a date; inclusive), or `COUNT`.
- `WKST` sets the first day of the week for weekly rules (default Monday); Google writes
  `WKST=SU` for Sunday-first weeks, and with `INTERVAL` ≥ 2 it decides which weeks are "on".
  *(Amended during the build, RFC 5545.)*
- The series' own start is always its first occurrence and counts toward `COUNT`, even when it
  isn't one of the rule's days; it keeps its exact stored start. *(Amended during the build,
  RFC 5545.)*
- Anything else (`BYSETPOS`, `BYMONTHDAY` lists, several
  ordinals, `HOURLY`…) is "unsupported".

`expand(series, from, to, exceptions)` returns the occurrences overlapping `[from, to)`:
- Occurrences are generated in the series' zone at the start's wall-clock time and turned into
  instants per occurrence, so 9:00 stays 9:00 across DST. A time skipped by spring-forward moves
  forward by the gap (2:30 → 3:30); on fall-back the first of the two times is used.
- Monthly on the 31st skips months without one; yearly on Feb 29 skips non-leap years; `-1FR` is
  the last Friday.
- `COUNT` counts generated occurrences including cancelled ones (RFC 5545).
- Exceptions replace their occurrence (matched by `original_start_*`); cancelled ones remove it.
  An exception moved into `[from, to)` from outside it is included.
- Parse/produce: `parseRule(line) → Rule | "unsupported"`, `formatRule(rule) → line`, round-trip
  tested.

### 5.3 Import from Google (`src/modules/integrations/`)

- `listEvents` uses `singleEvents=false` (window pull: `timeMin`/`timeMax`; incremental: sync
  token, as in Stage 2). Masters come with `recurrence` (RRULE, EXDATE, RDATE lines); changed
  occurrences come as their own items with `recurringEventId` and `originalStartTime`; cancelled
  occurrences as `status: cancelled` items with `recurringEventId`.
- For each item, skip it if `imports` already has its id (the sync token may resend it). Else:
  - **one-off event**: create an Orbit event;
  - **series master with a supported RRULE**: create a series; each EXDATE becomes a cancelled
    exception; each RDATE becomes a one-off event (Google rarely makes these);
  - **series master with an unsupported rule**: fetch its occurrences in the sync window
    (`events.instances`) and import each unseen one as a one-off, each with its own `imports`
    row. The master itself is not recorded, so every window pull fetches its instances again and
    the series keeps extending as the window moves;
  - **changed or cancelled occurrence** of an imported series: it belongs to the series as
    imported when Google last changed it (`updated`) at or before the series' `imported_at`;
    then it becomes an exception, if the series' `imports` row still points at an event. Google
    sends such occurrences only once the sync window reaches them, so this is judged by
    `updated`, not by when it arrives. One changed after the import, or with no `updated`, is a
    change at Google after import: recorded and skipped. One whose series isn't imported yet is
    left unrecorded, so it is considered again once the series is;
  - **cancelled item** with no imported series: record and skip;
  - **declined invite** (the developer's attendee response is `declined`): skipped and **not**
    recorded, so accepting it later at Google brings it in as new. One declined after import is a
    change at Google: it stays in Orbit (the developer decided);
  - **same iCalUID already imported from another calendar** (an invite on two calendars): record
    and skip.
  Every case writes an `imports` row, in the same transaction as the event it creates.
- Stage 2's `cancelEvents`, `deleteEventsMissingInRange` and `deleteBySource` no longer touch
  events. Retiring a calendar (deleted or unshared at Google) stops importing from it; its events
  stay.
- One-offs outside the sync window are imported once the window reaches them. Series expand
  without limit. The 3a "outside the sync window" notice is reworded to "Google Calendar events
  past <date> haven't been brought in yet."

### 5.4 Import from Canvas

- Canvas calendar events (VEVENTs that aren't assignments) are imported once per UID like Google
  one-offs. Canvas feeds don't use RRULE; one that has one is imported as a one-off at its first
  start. *(Claude's call.)*
- **Duplicate classes:** a Google event and a Canvas event are duplicates when they cover exactly
  the same instant range and their titles share a word of 4 or more letters, case-insensitive,
  ignoring bracketed course codes (`[CS3200.MERGED.202710]`). Example: "Databases" (Google) and
  "CS3200 Intro to Databases Sec 03 [CS3200.MERGED.202710]" (Canvas), both 1:35–3:15pm. The
  Google copy, named by the developer, is the one kept, whichever arrives first (connections sync
  in parallel):
  - an incoming Canvas event matching an existing event or series occurrence is skipped
    (recorded with `event_id` null);
  - an incoming Google event or series whose occurrences match Canvas-imported events that the
    developer **hasn't edited** (`updated_at = created_at`) replaces them: those events are
    deleted and their `imports` rows keep `event_id` null, so they never return. An edited
    Canvas copy is kept, and the Google one imported beside it.
  *(Claude's call.)*
- Canvas due items: unchanged from Stage 2 (non-goal above).

### 5.5 Reading the calendar

- `getCalendar(from, to)` loads one-off events overlapping the range, every series whose span can
  reach it (start before `to`, and no end or an end after `from`), and their exceptions; expands
  series with §5.2; feeds 3a's per-day read model unchanged.
- `CalendarItem` loses `source: "google" | "canvas"` and gains `origin: { provider, calendarName }
  | null` (from `imports`; null for events made in Orbit). `sourceColor` comes from the import's
  calendar while that calendar is still connected, else null (gray, or the area color).
- An occurrence's key is `event:<series id>:<original start>` so the panel and later editing can
  address it.

### 5.6 Disconnecting and unticking

- Disconnecting Google or Canvas, or unticking a calendar, stops future imports from it. Imported
  events stay: they are Orbit's. `imports` rows stay too, so reconnecting doesn't import
  duplicates. *(Claude's call; see §8 for the developer to confirm.)*
- Ticking a calendar again resumes importing its unseen events.

## 6. Testing (3b)

- **Unit (domain):** rule parse/format round-trips and "unsupported" cases; expansion for every
  frequency, interval, BYDAY, ordinal (`2TU`, `-1FR`), COUNT and UNTIL; DST spring-forward
  (9:00 stays 9:00; 2:30 → 3:30) and fall-back in `America/New_York`; a series in a zone
  different from the viewer's; month ends (31st), Feb 29, year end; exceptions moved in and out of
  the range; cancelled occurrences; the duplicate-title check.
- **Unit (application):** import decisions with fake ports: unseen vs seen ids, series with
  EXDATE/RDATE, unsupported rule → instances (extended on the next pull), an exception changed
  before the import but arriving later is imported and one changed after is skipped, invite on
  two calendars, declined invite not recorded, Canvas duplicate skipped in both orders (edited
  Canvas copy kept), deleted event not re-imported, nothing deleted when an item disappears at the
  source, default-area change re-applies only to events whose area wasn't set by the developer.
- **Integration (local Supabase):** the migration on Stage 2 data (synced rows gone, cursors
  cleared, Orbit rows kept); `imports` RLS with two users; same-owner FKs; export includes
  `imports`; account deletion removes it; the import transaction writes event and `imports` row
  together.
- **E2E:** Canvas fixture: connect → its event is on Today; a second sync with the fixture changed
  doesn't change it; disconnect → it stays. The two existing "disconnecting removes" E2E tests
  change to "stays".

## 7. Left to the builder

- Table and column names beyond those fixed above; how the import transaction is implemented (an
  RPC or a repository method), as long as the event and its `imports` row are written together.
- Batch sizes and how `events.instances` is paged.
- The exact wording of the panel's origin line.

## 8. Calls made for the developer to check

- **Disconnecting or unticking keeps imported events.** The alternative is asking "Also remove the
  N events from this calendar you haven't changed?". Stage 2's E2E tests change either way.
- **Existing synced events are re-imported** on the first sync after the migration (nothing has
  been edited yet, and it brings repeat rules in).
- **Changes to a series' occurrences made at Google after import are ignored**, like every other
  change after import; ones made before it are imported, even when they arrive later.
- **A calendar's default area re-applies** to its events whose area the developer hasn't set.
- **Declined invites** (developer's decision): not brought in while declined; one declined after
  import stays.
- **Canvas duplicates:** same exact time plus a shared 4+ letter title word; Google's copy kept.
- **Unsupported Google rules** become one-off events, extended as the sync window moves.
- **Canvas due items** keep Stage 2's sync until Stage 4.
