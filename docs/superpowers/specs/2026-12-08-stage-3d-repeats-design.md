# Stage 3d: Repeats (design)

Parent specs: `2026-12-04-orbit-v1-design.md` (§8 Stage 3), `2026-12-07-stage-3-calendar-views-design.md`
(§5.2 edits as pure functions, §5.3 the repeat-scope question), `2026-12-07-stage-3b-orbit-calendar-design.md`
(§2 "3d. Repeats", §5.2 repeat rules). 3c-1 and 3c-2 (editing, drag) are built and merged.

## 1. Intent

Orbit is the developer's only calendar, and many of their events repeat: Sleep every night, classes
and practices every week. Today an edit to a repeating event can only change one date ("this event").
Moving every night's Sleep, ending a class at the end of term, or changing practice from Tuesday to
Wednesday still needs Google Calendar, so Orbit can't replace it yet. 3d is the last piece of Stage 3:
after it, every change Google Calendar can make to a repeating event can be made in Orbit, the same way.

The developer is used to Google Calendar and uses Week a lot. They chose Google's behaviour: every
change to an occurrence of a repeating event asks "This event / This and following events / All events".

## 2. Goals, non-goals, anti-goals

**Goals**
- Every change to an occurrence asks the scope question, in Today and in Week: a drag (move, also to
  another day), a resize, a change made in the card (asked when the card saves, on close), a delete.
- The three scopes write the rows Google's model would (§5.2), all at once or not at all.
- Undo after every scope restores exactly what was there.
- The Repeat field in the card becomes editable: Google's presets plus "Custom…" with every option of
  the 3b §5.2 subset. A one-off can be made repeating; a series can stop repeating.
- "All day" can be switched on a repeating event (for this and following, or all events).

**Non-goals**
- Writing anything to Google or Canvas.
- Rules beyond the 3b §5.2 subset (several ordinals, `BYSETPOS`, hourly). A Google series with an
  unsupported rule is already imported as separate one-offs (`import-plan.ts`), so no stored series has
  one; 3d doesn't change that.
- Changing a series' time zone. Repeating tasks (Stage 4).
- An optimistic preview of every occurrence of a series edit (see §5.4).

**Anti-goals (a failure even if it works)**
- A series left half-written: a week shown twice, a missing week, an exception pointing at nothing.
- A repeating event at the wrong wall-clock time after a daylight-saving change.
- A later sync re-importing or changing what the developer edited or deleted.
- A dialog that saves something the developer didn't choose: Escape or Cancel saves nothing.
- Titles, notes, locations or links in logs or telemetry.

## 3. Constraints

- Orbit rules: `.claude/rules/architecture.md`, `privacy-security.md`, `time.md`. The domain is pure
  (no clock); instants are UTC plus an IANA zone; ranges are half-open; repeats expand in the event's zone.
- Every database function is `security invoker`, takes the owner from `auth.uid()` (never the input),
  and has two-user integration tests. RLS stays the enforcement; the application layer checks ownership too.
- No new runtime dependency. The expander, `parseRule`/`formatRule` and `describeRule` in
  `src/modules/events/domain/recurrence.ts` are the base.
- The editor's save model stays: one save queue per item, the pending overlay, server-time freshness
  (`savedAt`/`asOf`), toasts with Undo.

## 4. Approaches

**Asking the scope on a drag (the developer chose A)**
1. **A. Ask on every drop. Chosen.** After a drag, resize, card save or delete of an occurrence, a small
   dialog asks the scope. As in Google Calendar, which the developer is used to.
2. B. A drag changes that date only; the toast offers "All events" beside Undo. Fewer clicks for one-day
   nudges, but unlike Google, and the option disappears with the toast. Rejected by the developer.

**Writing a series edit (the developer chose 1)**
1. **Domain plans, one database function writes. Chosen.** Pure TypeScript functions decide the rows
   (end the old series, start a new one, drop or re-key exceptions). One Postgres function applies the
   whole list in one transaction, like the existing `restore_event` and `import_events`. Undo sends the
   inverse list through the same function. The DST and month-end rules stay in tested domain code.
2. App writes rows one at a time through the existing repository calls. Rejected: a failure halfway
   leaves a broken series (anti-goal).
3. The database function decides the split itself. Rejected: the rules would be rewritten in plpgsql,
   a second copy the domain tests don't cover.

## 5. Design

### 5.1 The scope question

- A modal dialog: title "Change repeating event" (or "Delete repeating event"), three choices
  "This event", "This and following events", "All events", and Cancel. Focus is trapped; Escape is
  Cancel; the first choice has focus. Same in Today and Week, on desktop and touch.
- Asked only for an occurrence (or exception) of a series. A one-off saves as today.
- **Drag and resize:** on drop, the block stays drawn at its new place (lifted look) while the dialog is
  open. A choice saves; Cancel or Escape slides it back and saves nothing.
- **Card:** the card collects changes and saves on close (3c-1). On close of an occurrence's card with
  changes, the dialog opens before anything saves. Cancel keeps the card open with the changes.
- **Delete:** the card's Delete asks "Delete repeating event" with the same three choices.
- **Changes only a series can take** (the repeat rule, the All day switch): "This event" is not offered.
  On the series' first occurrence, "This and following" is the same as "All events", so only "All events"
  is shown (Google does the same).
- **Toasts:** "Moved Sleep to 11:30pm" for this event; "Moved this and following Sleep events to 11:30pm";
  "Moved all Sleep events to 11:30pm"; matching texts for resize, update and delete. All with Undo.

### 5.2 What each scope writes (pure domain, `src/modules/events/domain/series-edit.ts`)

Inputs: the series row, its exceptions, the chosen occurrence (`originalStart`), the patch (or delete),
the zone. Output: a list of writes (`insert` / `update` / `delete` rows) and the inverse list for Undo.
The Stage 3 spec §5.2 rules, made exact:

- **This event:** unchanged from 3c (an exception row; delete = a cancelled exception).
- **All events:**
  - Fields other than timing (title, area, location, link, notes, busy) are written to the series and to
    every exception. Cancelled exceptions stay cancelled.
  - A timing change gives every occurrence the chosen one's new wall-clock time and duration (so
    10:45pm → 11:30pm stays 11:30pm across DST). When the chosen occurrence is an exception that was
    already moved, the series takes its new time all the same (a 9:00 series whose one date was moved to
    10:00, then dragged to 11:00 with All events: every week at 11:00). *(Claude's call.)* A move to
    another day changes only the dragged weekday in a weekly rule: a Mon/Wed/Fri class whose Friday is
    dragged to Saturday meets Mon/Wed/Sat (the developer's choice). If the new day is already in the
    rule, the two merge (Mon/Wed/Fri with Friday dragged to Wednesday: Mon/Wed). Daily rules shift their
    start by the days moved; a monthly "on the 8th" moved to the 10th becomes "on the 10th"; "2nd Tuesday" moved to a
    Thursday becomes "2nd Thursday". Exceptions are re-keyed to where their occurrence now falls (a
    time change moves every key; a weekday change moves only that weekday's keys) and keep their own
    moved times. When two days merge, the dragged day's exceptions are dropped.
    *(Amended during the build:)* re-keying is kept for time changes and daily/weekly day moves; a
    monthly or yearly day change is treated as a shape change, so its exceptions are dropped. A
    monthly or yearly move onto a day a month lacks (the 31st, Feb 29) rolls forward to the next month
    (year) that has it. A weekly move across midnight moves the other weekdays by the same wall-clock
    change (Mon/Wed/Fri at 11pm, Friday dragged to Saturday 12:30am: Mon/Wed/Sat at 12:30am), per
    "only the dragged weekday". Exceptions re-key by the days dragged (from the rule date), whatever
    the rule's week start; a rule every nth week keeps them in their own rule week.
  - A new repeat rule (or an All day switch) replaces the series' shape: exceptions are dropped
    (Stage 3 spec: "changing the days of the week removes them"). If the new rule doesn't produce the
    series' start date (Tuesday practice changed to Wednesdays), the start moves to the first date the
    new rule produces on or after it, so no stray Tuesday is left (the expander always shows the start).
    *(Claude's call; the same for This and following, from the chosen occurrence.)*
  - Delete: the series row and all its exceptions.
- **This and following** (the chosen occurrence is not the first):
  - The old series ends the day before the chosen occurrence, or the day before the new series' first
    date if the move puts it earlier (a daily event's Dec 10 dragged to Dec 9: the old series ends Dec 8,
    so Dec 9 isn't shown twice). `UNTIL` = the end of that day in the series' zone (timed) or that date
    (all-day). A `COUNT` rule becomes `UNTIL` on the old series, and the
    new series gets the remaining count.
  - A new series starts at the chosen occurrence with the patch applied (the same shift rules as All
    events), the old rule otherwise (or the new rule).
  - Changed exceptions on or after the chosen occurrence are dropped (as Google does); earlier ones stay.
    Deleted dates (cancelled exceptions, incl. Google's EXDATEs) move to the new series, re-keyed by the
    same shift, so a day deleted for a trip stays deleted. *(Claude's call.)* A rule change drops them.
  - When the chosen occurrence is itself an exception, its changes are the new series' first occurrence
    plus the patch, and its row is dropped.
  - Delete: only the old series' new `UNTIL` and the dropped exceptions; no new series.
  - On the first occurrence it is All events.
  - *(amended during the build)* A moved exception whose change keeps its shown day stays an exception of
    the new series on that day, not dropped. A cut on or before the series' first occurrence is planned as
    All events. A weekly move to a later day starts the new series at the chosen date, so the dates in
    between stay.
- **Making a one-off repeat:** the row gets a rule; no dialog. **Stopping a series** ("Does not repeat"): no
  scope question. The series ends the day before the chosen occurrence, which becomes a one-off with the
  card's changes; later dates and their exceptions go, earlier dates stay (they are history).
  *(Claude's call: one meaning, and past dates are never deleted by it.)*
  *(amended during the build)* "Later" goes by an exception's original date: one keyed on or after the
  stop date but moved before it is deleted too, as Google does; Undo brings it back.
- **Imports:** a series imported from Google keeps its `imports` link on the old series row; a new
  series from a split has none. Sync never re-imports a recorded id, so edits and deletions stick.
- Every new row is "edited" for `import_events` (`updated_at > created_at`), as `restore_event` does.

### 5.3 Saving (`apply_series_edit`)

- A Postgres function `apply_series_edit(p_writes jsonb)`, `security invoker`, owner from `auth.uid()`:
  applies the inserts, updates and deletes in order, in one transaction. Any failure (RLS, a check, a
  foreign key) rolls back everything. The JSON never sets `owner_id`.
- The application layer (`src/modules/events/application/edit-events.ts`) loads the series and its
  exceptions, checks ownership, checks the occurrence is generated by the series (as `resolveTarget`
  does now), calls the domain planner, and sends the writes through a new repository method.
- The server actions take a `scope` (`"this" | "following" | "all"`) next to the target; the input is
  validated with Zod. Undo gets a new kind carrying the inverse writes, validated the same way and
  re-checked for ownership on the server.
- `savedAt` / `asOf` freshness and the per-item save queue apply unchanged. The queue key of a series
  edit is the series (every occurrence key of it waits behind it).

### 5.4 The view while saving

- "This event" keeps 3c's overlay (the block shows its new place at once).
- "This and following" and "All events": the chosen occurrence shows its new place at once (the same
  overlay); the other occurrences move when the server's new days arrive (one refresh, usually well
  under a second), with the existing FLIP slide. *(Builder's call: if expanding the edited series on the
  client is simple with the existing domain expander, it may preview all occurrences.)*

### 5.5 The repeat editor (card)

- The Repeat field becomes a select, its presets computed from the event's start, as Google words them:
  Does not repeat; Daily; Weekly on Tuesday; Monthly on the second Tuesday; Monthly on day 8;
  Annually on December 8; Every weekday (Monday to Friday); Custom….
  The current rule shows as its preset, or as its `describeRule` text when it is custom.
- **Custom…** opens a small dialog like Google's: Repeat every [n] [day/week/month/year]; for weeks,
  toggles M T W T F S S; for months, "on day 8" or "on the second Tuesday" (or "last Tuesday" when it is
  the last); Ends: Never / On [date] / After [n] occurrences. Done saves the rule into the card's draft;
  the card's close saves it (with the scope question for an occurrence).

### 5.6 Testing

- **Domain unit tests** (fixed zones, no clock): each scope for move, resize, field change, rule change
  and delete; This and following on the first, a middle and the last occurrence; COUNT split; weekly day
  shift across a week boundary; monthly day and nth-weekday shifts; all-day series; a series in
  `America/New_York` across the March and November changes (the wall time stays); the fall-back repeated
  hour; month and year ends; a viewer zone different from the series zone; Undo's inverse restores the
  exact rows; presets from a start date (incl. the last weekday of a month).
- **Integration** (local Supabase): `apply_series_edit` with two users (another user's rows are refused,
  the input's `owner_id` is ignored), a failing write rolls back the whole list, Undo round trip, a
  later `import_events` neither re-imports nor overwrites an edited or split series.
- **Component:** the dialog after drop, resize, card close and delete; Cancel and Escape save nothing and
  slide back; series-only changes hide "This event"; the first occurrence shows only All events.
- **E2E (Playwright):** in Week, drag an occurrence of a weekly event to another day, choose All events,
  reload: every week moved. Make an event repeat weekly from the card; delete this and following.

## 6. Stage split (Claude's call, for the developer to check)

3d is two usable halves, like 3c:
- **3d-1, the three choices:** the scope dialog everywhere, `series-edit.ts`, `apply_series_edit`,
  Undo, the All day switch on series. *Usable:* move every night's Sleep in one drag.
- **3d-2, the repeat editor:** presets, Custom…, one-off ↔ series. *Usable:* create and change repeats
  without Google.

## 7. Calls made for the developer to check

- The stage split in §6.
- A day move onto a day already in the weekly rule merges the two (Mon/Wed/Fri, Friday → Wednesday:
  Mon/Wed).
- All events overwrites changed fields on exceptions too; a time shift keeps exceptions' own moved times.
- Stopping a series keeps the chosen occurrence as a one-off and earlier dates; no scope question.
- A new rule moves the start to its first date on or after the old one (no stray old-day occurrence).
- All events with a time change sets every occurrence to the chosen one's new time, even when it was an
  already-moved exception.
- This and following keeps deleted dates deleted on the new series; changed ones are dropped as before.
- A This and following move to an earlier date ends the old series before it, so no day shows twice.
- Only the chosen occurrence previews immediately for series scopes (§5.4).
- Toast texts in §5.1.

## 8. Left to the builder

- The JSON shape of the writes and the Undo kind, and the repository method's name.
- Dialog styling, following the prototype's cards and buttons.
- Whether the queue key for series edits is the series id or every loaded occurrence key.
- Plan structure and task order, per `superpowers:writing-plans`.
