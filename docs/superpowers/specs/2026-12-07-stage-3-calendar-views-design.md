# Stage 3: Calendar views (design)

Status: approved by the developer · 2026-12-07.
Parent spec: `docs/superpowers/specs/2026-12-04-orbit-v1-design.md` (§5 Today and Week, §6.2,
§7.5–7.7, §8 stage 3). Visual spec: `docs/design/prototype.html` (Today and Week tabs).
This document narrows the parent spec for Stage 3 and records the calls it left open.

## 1. Intent

Stage 2 made the data real and showed it as a plain list. The developer now wants Orbit to look and
work like the calendar they designed: Today as a day timeline, Week as a 7-day grid, Month for the
big things. The calendar shows even when nothing is connected, and they can add their own events
on it, including weekly repeats (gym on Mon and Wed). Success: Orbit replaces Google Calendar for
looking at the week, and for planning their own time.

They use Orbit on a laptop for now. The phone comes in Stage 7, so nothing built here may depend
on dragging or hovering alone.

## 2. Goals, non-goals, anti-goals

Stage 3 ships in two parts, each its own branch and pull request, merged after the developer
approves it:

**3a. The views (read-only)**
- **Today**, at `/`:
  - A day timeline at 1px per minute, from 8am to midnight. If the day has a timed event before
    8am, the timeline starts at that event's hour instead.
  - All-day events sit in a row above the timeline.
  - The Now strip, shown when viewing today: the current block and the time left in it (with a
    progress bar), or "Free until 2pm"; then "Then <title> at <time>.", or "Nothing else today."
  - The "now" line on the timeline uses the Orbit mark, and moves as time passes.
  - The header has the day's name and date, "Xh planned" and "Xh Ym free" (free = the timeline's
    hours not covered by busy events), and ‹ Today › to browse to any day.
  - The side column has "Due from Canvas": due and overdue Canvas items for that day and the next
    7 days, plus anything overdue. Overdue is red. A "Schedule" button comes in Stage 4.
- **Week**, at `/week`:
  - A 7-day grid starting on the profile's `weekStartsOn`, any week, with ‹ This week ›.
  - Day headers show the date and "Xh planned". A day with 10h or more is shown in red ("heavy").
  - A short line under the title, from a template: "Tuesday and Thursday are heavy. Sunday is
    open." A day with under 2h planned is "open".
  - A top row holds all-day events and due items ("Due: Systems problem set 6"; "Missed: …" in red
    for overdue).
  - Clicking a day name opens that day in Today.
- **Month**, from a Week | Month toggle on the Week page (not a new tab):
  - Only due items, all-day and multi-day events, and big events: titles matching the prototype's
    `BIG` words (final, exam, midterm, interview, presentation, showcase, competition, open,
    flight), up to 3 per day, then "N more".
  - "Exams, deadlines and big events. Open a day for the rest." Clicking a day opens it in Today.
- **Blocks** use the Classic tinted style, coloured by life area, with overlapping events side by
  side in lanes. Synced blocks carry a small source label in their panel, not on the block.
- **Clicking any block** opens its panel (§5.3): read-only in 3a.
- **With nothing connected** the calendar still renders, empty, with one quiet line: "Nothing
  planned." Week and Today never show the old "connect your calendar" empty state again.
- Browsing outside Google's sync window (8 weeks back, 26 weeks ahead) shows a quiet line:
  "Google Calendar events before <date> / after <date> aren't synced." Nothing is fetched on
  demand. *(Claude's call.)*
- Navigation state lives in the URL (`/?date=2026-12-09`, `/week?start=2026-12-07`,
  `/week?view=month&month=2026-12`), so Back, reload and links work.
- The Stage 2 agenda list (`src/components/agenda/`) and its `buildAgenda` are replaced.

**3b. Editing**
- Orbit's own events: create, edit, move, resize, delete.
  - Click empty space: a 1-hour event at the half hour under the pointer, panel open with the title
    focused. Drag on empty space: an event over the dragged range.
  - Drag a block to move it (across days on Week). Drag its bottom edge to resize. Times snap to
    15 minutes. Nothing goes before 00:00 or past midnight.
  - Every one of these also works from the panel (title, day, start, end, all day, repeat, area,
    location, notes, Delete), so nothing needs dragging. Blocks are focusable; Enter opens the
    panel.
  - After each change a toast says what happened, with Undo: "Moved Gym to Wed 7pm. It overlaps
    Dance rehearsal." Undo restores the previous state on the server.
- **Weekly repeats** for Orbit's own events (§5.4): "Doesn't repeat" or "Weekly on" chosen days,
  ending never or on a date. Changing or deleting one occurrence asks: This event / This and
  following / All events.
- **The panel saves as you go** (the developer chose this, as in the prototype): each field saves
  when you leave it, with no Save button. For a repeating event the scope question is asked once,
  at the first change in a panel visit, and that answer covers every change until the panel
  closes. One toast with Undo per panel visit, not one per field (§5.4).
- **Synced events stay read-only** ("Set by Google Calendar. Change it there."). Dragging one
  snaps it back with a toast saying so. The one thing Orbit lets you change is the **area**: the
  panel's Area select writes an `event_overlays` row (§5.5). For a repeating Google event it asks
  "This event / All events" each time (the developer chose this).
- **Re-plan motion:** when a block's position or size changes (a move, an undo, a resize, an edit
  in the panel), it glides from where it was to where it is now (FLIP, 480ms, the prototype's
  easing). Off when the system asks for reduced motion.

**Non-goals (later stages)**
- Meals, snacks, walks and leave times ("Leave 1:55pm"), and the "Moved from" / "Fit in by Orbit"
  notes: Stage 5 (Autopilot). The Now strip has no "Leave at" part yet.
- "Not scheduled yet", the Week "Needs a time" strip, dragging tasks onto the calendar, the add
  bar's live preview, marking tasks done: Stage 4.
- "From Orbit" notices, "Slipping", "What should I do?" on free gaps: Stages 5–6.
- Recording what actually happened on past days (done / skipped / actual times on events): Stage 6,
  where Me and habits use it. *(Claude's call, see §8.)*
- Places: the panel has a free-text Location until Places arrive in Stage 5.
- Phone layouts: Stage 7.
- Repeats other than weekly (daily, every 2 weeks, monthly): not in v1.

**Anti-goals (a failure even if it works)**
- Anything written to Google or Canvas, or a synced event changed in Orbit's database by the user.
- A repeating event showing at the wrong wall-clock time after a daylight-saving change.
- An edit lost silently: a failed save must show an error and put the block back.
- Event titles, notes or locations in logs or telemetry.
- The calendar looking like a generic calendar library rather than the prototype.

## 3. Constraints

- Orbit rules: `.claude/rules/architecture.md`, `privacy-security.md`, `time.md`. In particular:
  the domain is pure and never reads the clock; instants are UTC with an IANA zone; all-day ranges
  are local dates with an exclusive end; ranges are half-open.
- Everything is shown in the profile's time zone and time format.
- Next.js 16 with Cache Components (`cacheComponents: true`). Pages that read the session either
  stream behind `<Suspense>` or declare `instant = false`.
- No new runtime dependency is needed. If one is proposed, pnpm's 7-day `minimumReleaseAge` applies.

## 4. Approaches considered

**The calendar itself (the developer chose A):**
1. **A. Orbit's own components, ported from the prototype. Chosen.** The prototype already has the
   logic (lanes, 15-minute snapping, pointer-based drag and resize, FLIP motion). It is rebuilt as
   React components with pointer events, and the layout math becomes pure, tested domain functions
   that Stage 4's scheduler reuses (parent §7.5). Matches the design exactly; no new library.
2. **B. A calendar library (FullCalendar, react-big-calendar). Rejected.** Drag and views come
   ready-made, but its markup and styles would fight the prototype's look. The re-plan motion
   doesn't fit how these libraries render, and some FullCalendar features are paid.

**Storing repeats (the developer chose A):**
1. **A. One series row plus exceptions. Chosen.** The Google / iCalendar model. A series is one
   `events` row with a weekly rule. A changed or deleted single occurrence is its own row that
   points at the series. "This and following" ends the old series and starts a new one.
   Occurrences are expanded on read by a pure domain function.
2. **B. One row per occurrence, written ahead. Rejected.** Simpler reads, but "never ends" needs a
   job that keeps writing future rows, and "all events" edits rewrite many rows.

## 5. Design

### 5.1 Data (3b's migration)

Changes to `events`, Orbit rows only (`source = 'orbit'`); synced rows don't use these columns:
- `recurrence text`: one RRULE line, limited to the subset Orbit writes:
  `FREQ=WEEKLY;BYDAY=MO,WE` with an optional `UNTIL`. For timed series `UNTIL` is a UTC instant at
  the end of the last day in the series' zone; for all-day series it is a date. Parsed and
  produced only through a Zod-checked domain type, never stored from user text.
  *(The parent spec's RFC 5545 format, so a later "write to Google" needs no conversion.)*
- `recurring_event_id uuid` and `original_start` (`original_start_at timestamptz` or
  `original_start_date date`, matching the series' timing shape): set on an exception row. The pair
  identifies which occurrence it replaces. A deleted occurrence is an exception row with
  `cancelled = true`.
- Checks: only `source = 'orbit'` rows may have `recurrence` or `recurring_event_id`; a row can't
  have both; an exception has exactly one `original_start_*`. The foreign key
  `(owner_id, recurring_event_id) → events (owner_id, id) on delete cascade` deletes exceptions
  with their series, and keeps them same-owner (the Stage 2 pattern).
- Unique `(recurring_event_id, original_start_at)` and `(recurring_event_id, original_start_date)`.

New table `event_overlays`: Orbit's own data about a synced event, for one occurrence or for a
whole repeating series.
- `owner_id`, `life_area_id` (nullable), `created_at`, `updated_at`, and exactly one target:
  - **one occurrence:** `event_id`, the synced row. Every Google occurrence already has its own row
    (Stage 2 syncs with `singleEvents=true`) and re-sync updates rows in place, so it survives
    re-syncs;
  - **a whole series:** `calendar_source_id` + `ical_uid`. Occurrences of a Google repeating event
    share their iCalUID within a calendar, so this also covers occurrences synced later.
- A check enforces exactly one target. Unique `(owner_id, event_id)` and
  `(owner_id, calendar_source_id, ical_uid)` (partial indexes). Same-owner foreign keys to
  `events`, `calendar_sources` and `life_areas`; `on delete cascade` from the event and the
  source, `set null` from the area.
- Disconnecting, or unticking a calendar, deletes its events and so its overlays. Ticking it again
  starts fresh. *(Claude's call: the same rule Stage 2 applies to the events themselves.)*
- Later stages add columns (done, skipped, actual times, note) here.

RLS on both, with the standard template (`to authenticated`, owner predicate, `with check` on
writes), and two-user integration tests. Export includes `event_overlays`. Account deletion
cascades.

### 5.2 Domain (pure, in `src/modules/events/domain/`)

- **`calendarItems(range, zone, …)`**: the one read model both views use. It takes synced events
  (with their sources and overlays), Orbit series and exceptions, single Orbit events, due tasks and
  areas, and returns one list of items for the local days in `[from, to)`. Each item has a key,
  kind (event or due), title, timing (timed instants or all-day dates), area, source, whether it is
  editable, and for an occurrence its series id and original start. It carries over Stage 2's
  rules: only included calendars, no cancelled events, shared invites shown once.
- **`expandWeekly(series, exceptions, range)`**: occurrences of a weekly series in a range,
  computed on wall-clock time in the series' zone (9:00 stays 9:00 across DST), then replaced or
  removed by exceptions. In a spring-forward gap the occurrence shifts forward by the gap (2:30am
  → 3:30am), as Google does. In the fall-back overlap it takes the first (earlier) instant.
- **Area resolution** for a synced event: its occurrence overlay, then its series overlay, then the
  calendar's default area, then title keywords (Stage 2's `resolveAreaId`). Orbit events use their
  own `life_area_id`.
- **Is a synced event repeating?** Yes when another row in the same calendar source shares its
  `ical_uid` (Stage 2 doesn't store Google's `recurringEventId`). Only then does the panel ask
  "This event / All events".
- **`layoutDay(items, day, zone)`**: top and height in minutes from the timeline start, lanes for
  overlaps (the prototype's `lanes`), events crossing midnight clipped to the day.
- **Day stats**: planned (busy minutes), free, heavy (≥ 10h), open (< 2h), and the Week sentence.
- **Big for Month**: due items, all-day and multi-day events, and `BIG` title words.
- **Edits as pure functions**: move, resize, set times, and for a series the three scopes
  (this event / this and following / all events). Each returns the rows to write. "This and
  following" sets the old series' `UNTIL` to the day before the chosen occurrence, creates a new
  series from it, and drops the old series' exceptions after the split (as Google does).
  "All events" moved by a time shift keeps the exceptions; changing the days of the week removes
  them.

### 5.3 Screens and components

- **Today** (`src/app/(app)/page.tsx`): header, Now strip, timeline (left), side column (right):
  Due from Canvas, and the event panel when a block is selected. The page reads `?date=`.
- **Week** (`src/app/(app)/week/page.tsx`): header, Week | Month toggle, ‹ This week ›, the top
  row (all-day and due), the grid. Reads `?start=`, `?view=`, `?month=`. The panel opens as a side
  sheet on the right, like the prototype's `#dsheet`.
- **Panel**, for every block: title, "Set by Google Calendar. Change it there." (synced), Day,
  Time, Repeat (Orbit), Area, Location, Notes, From ("Google Calendar · <calendar name>", "Canvas",
  "You, in Orbit"), Delete (Orbit). In 3a every field is read-only. In 3b Orbit events are
  editable and save as you go; synced events have only Area.
- **The repeat-scope question** is a small dialog: "Change only this event, this and following, or
  all events?". It's skipped when the event doesn't repeat.
- **Toasts with Undo** (`aria-live`), one at a time, 6 seconds.
- Client components only for the interactive parts (timeline, grid, panel, toasts). The pages
  stay Server Components and load the visible range.
- Accessibility: blocks are buttons named like "Study: Linear Algebra, 9am to 12:30pm,
  School"; the grid has day and time labels for screen readers; focus moves into the panel and back
  to the block when it closes; the scope dialog traps focus.

### 5.4 Saving (3b)

- Server actions in a composition root (`src/app/(app)/calendar-actions.ts`) validate input with
  Zod and call application use cases (`createEvent`, `updateEvent`, `deleteEvent`,
  `setEventArea`). Each use case checks ownership (`requireOwned`), and RLS enforces it again.
- A synced event can't be edited or deleted by any use case. The repository refuses writes to
  `source <> 'orbit'` rows besides overlays.
- **Panel saves:** a field saves when it loses focus (text) or on change (selects, times, toggles),
  each through an action. The first change in a panel visit to a repeating event opens the scope
  dialog; the answer is kept for that visit. When the panel closes, one toast sums up the visit
  ("Saved changes to Gym") with Undo, which restores the state from when the panel opened.
  *(Claude's call: one toast per visit, shown at close.)*
- **Drags** (move, resize) save on drop. For a repeating event the scope dialog opens at the drop.
  One toast per drag.
- **New events:** clicking or dragging on empty space makes a client-only draft and opens the
  panel. It is saved the first time it has a title. Closing the panel with no title discards it.
  The database keeps requiring a title.
- The client applies a change optimistically (`useOptimistic`). On failure the block goes back and
  a toast says "Couldn't save. Try again."
- Undo calls the inverse change through the same actions. Undoing a delete recreates the event.
  Undoing a series edit restores the series row and the exceptions it had.
- Logs carry the user id, event id and an error code only.

### 5.5 Synced events in 3b

Read-only, except Area. Changing a synced event's area in its panel:
- not repeating: upserts its occurrence overlay;
- repeating: asks "This event / All events". This event upserts the occurrence overlay. All events
  upserts the series overlay and deletes that series' occurrence overlays, so every Tuesday
  matches.

Choosing the calendar's default area again removes the overlay it would otherwise need. Overlays
apply on Today, Week and Month.

## 6. Testing

- **Domain unit tests**, with an injected clock and fixed zones:
  - `expandWeekly`: Mon/Wed series over a month; `UNTIL` on the last day; series in
    `America/New_York` across the March and November DST changes (the 9:00 stays 9:00; an
    occurrence in the spring-forward gap; one in the fall-back overlap); a viewer zone different
    from the series' zone; month and year ends; exceptions that move, cancel and retitle an
    occurrence.
  - The three edit scopes, including "this and following" on the first occurrence (it becomes
    "all events") and on the last.
  - `layoutDay`: overlapping lanes, an event crossing midnight, an event before 8am stretching the
    timeline, all-day events.
  - Day stats, the Week sentence, Big for Month, area resolution with overlays.
- **Integration (local Supabase)**: RLS for `event_overlays` and the new `events` columns with two
  users; the checks refuse recurrence on synced rows and an exception pointing at another user's
  series; occurrence and series overlays survive a re-sync, a series overlay covers a newly synced
  occurrence, and both disappear on disconnect.
- **Component tests**: the timeline and grid render blocks at the right top and height; the panel
  is read-only for synced events; the scope dialog appears only for repeats.
- **E2E (Playwright)**: an empty Today and Week with nothing connected; create by click and by
  drag; a draft discarded without a title; move across days; resize; edit in the panel (saves
  without a button, one toast at close); a weekly repeat with each of the three scopes; Undo; a
  synced event that won't move; changing a synced event's area, for this event and for all events
  of a repeating one; browsing days and weeks
  through the URL; Month opening a day; reduced motion turns the glide off.

## 7. Left to the builder

- Component and file names, beyond the layers.
- How the Now strip and now line update (a client timer, every minute is enough).
- Exact pixel sizes on Week (the prototype is 0.6px per minute there), scroll position on open
  (scroll so the current time, or the first event, is near the top).
- Whether the event body streams behind `<Suspense>` so the page frame shows instantly, or the
  pages keep `instant = false`.
- The heavy and open thresholds may be tuned if real weeks look wrong; keep them in one place.
- How many weeks Month and Week prefetch.

## 8. Calls made for the developer to check

- **Recording what happened** (done, skipped, actual times on past events) moves to Stage 6. The
  parent spec lists it under Today, but nothing reads it until Me and habits in Stage 6.
- **Overlays in Stage 3 hold only the area.** Other columns arrive when they're used.
- **Overlays are keyed by the synced event row, or by calendar + iCalUID for a series**, not the
  parent spec's composite key. A repeating Google event is recognised by a shared iCalUID.
- **Unticking a calendar or disconnecting drops its overlays** along with its events.
- **The panel shows one toast per visit, at close**, and Undo restores the whole visit.
- **A new event without a title is discarded** when the panel closes.
- **Outside the Google sync window** the calendar says so, rather than fetching more.
- **Due from Canvas on Today** shows the next 7 days and anything overdue, read-only until Stage 4.
- **Heavy is 10h or more and open is under 2h**, for the day headers and the Week sentence.
- **The timeline starts at 8am** unless an event starts earlier that day.
- **3a and 3b are separate pull requests.**
- **Overlaps (decided with the developer after 3a's first build):** events starting less than an hour
  apart sit side by side; a later start draws on top, a step (12%) to the right of what it overlaps,
  or on the right half of a longer event it sits inside. Titles stop with "…" before a block drawn
  over them. Week columns keep 10px free on the right; side-by-side blocks keep 2px apart.
- **Block look (developer chose "B" over Google-style solid fills):** the prototype's tint at 22%
  with a dark title in the block's hue. An event with no area takes its calendar's color (Google's
  pale calendar color, darkened to 42% lightness), else gray.
