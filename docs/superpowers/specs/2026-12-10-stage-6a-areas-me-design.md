# Stage 6a: Areas and Me (design)

Parent spec: `docs/superpowers/specs/2026-12-04-orbit-v1-design.md` (§5 Areas, Me, Today's side
column; §6.1 `insights`; §6.2 `habits`, `people`, `checklist_items`, `goals`; §8 Stage 6). Follows
Stage 5 (`2026-12-09-stage-5-autopilot-design.md`). Stage 6 is split (developer's choice): **6a**
is Areas, habits, Slipping and Me; **6b** is Ask Orbit, the LLM adapter and routine suggestions.

## 1. Intent

The developer wants to look at Orbit and understand themselves: where their time goes, what they
do more or less of, when in the day they do things, how often they see friends, whether they keep
their goals. Areas shows each part of life on its own page; Me pulls it together with a recap,
goals, a few charts and patterns Orbit noticed.

**Built for everybody (developer's direction, as in Stage 5).** Every section works the same for
every user; what fills it comes from that user's own areas, calendar, tasks and habits. The code
never names an area or an activity. Someone with "Soccer" and "Part-time job" sees their own
pages, filled from their data. The prototype's per-area content (a Courses table with grades, an
Applications tracker, "Before Saturday" lists) is the developer's own data, not code to copy.

**Success:** the developer opens Me on a Sunday night and sees, from their real calendar: which
areas took the week compared with normal, which habits they kept (a square per week), what's
fading, when in the day they do things, and three to five true sentences about themselves, each
saying where it came from. On Today, a habit that's fallen behind shows under Slipping with a
one-tap "Plan Sun 9:30am".

## 2. Goals, non-goals, anti-goals

**Goals**
- Areas: list and detail with coming up, hours, weekly average, a templated status line, habits,
  people, checklists; create, rename, recolor and archive areas.
- Habits declared by the user (or confirmed from an Orbit suggestion), counted from matching events
  and check-offs; streaks and a square per week.
- People: who you want to keep seeing, how often, and when you last did (from events, or set by
  hand).
- Slipping on Today's side column, with a one-tap plan into the first free slot.
- Me: this week vs the 6-week average, 8-week trends, goals, a time-of-day heatmap, and patterns.

**Non-goals (6a)**
- Ask Orbit, the LLM, and LLM rewording of status text (6b).
- "Orbit noticed" routine suggestions ("You eat lunch around 1:30, make that your usual?") (6b,
  developer's choice).
- Enjoyment ("which hobby do I enjoy most") and marking events done or skipped: Orbit only sees
  time, not feelings (developer's choice: left out for now).
- A Stages list (Applying → Interview): applications are tasks with due dates (developer's choice).
- Free-form custom lists with user-defined columns.

**Anti-goals**
- Hard-coded per-area content: any rule, list, template or pattern that only makes sense for one
  kind of area or one person.
- A swamp: a stats page per area, or Me as a wall of charts. Patterns surface only when the data
  says something.
- Made-up numbers: every figure and sentence must be computed from the user's data, with its source.
- Logging personal content: area names, habit titles, people's names and checklist text never go to
  logs or telemetry.

## 3. Approaches

Where the numbers (hours, streaks, Slipping, patterns) get computed:

1. **Computed when a page opens (chosen).** Pure functions in a new `insights` domain module take
   the last 8 weeks of events, tasks, habits, check-offs, people and the suggestion log, and return
   the recap, squares, patterns and Slipping. Like `planBasics`: the server runs it in `data.ts`.
   Always current (fix an event's area and Me changes at once), no stored stats, nothing extra for
   account deletion, easy to test with a fixed clock across DST and zones. A user's 8 weeks is a
   few hundred rows.
2. **A weekly snapshot table** written by a Sunday job. Rejected: stale until Sunday, corrections
   don't show, another table and job for deletion to cover.
3. **SQL views/functions.** Rejected: logic split between SQL and TypeScript, and local-day /
   time-of-day bucketing by IANA zone is much harder to get right and test in SQL.

If years of history ever make (1) slow, (2) is the upgrade.

## 4. Decided

### Shared rules for every number

- **History window:** the last 8 full weeks plus this week, in the profile's zone, weeks starting
  on the profile's `weekStartsOn`. Google sync already imports 8 weeks back, so numbers are real on
  day one.
- **Which events:** occurrences in the window, with repeating series expanded the way the calendar
  already does (`occurrences` in the events domain); cancelled occurrences excluded; `busy = false`
  events still count (Claude's call: time spent is time spent).
- **Hours:** timed events only (all-day excluded), clipped to the week, counted by area. Overlapping
  events in the same area count once (merge the intervals). Scheduled task blocks are events and
  count. Meals, walks and wind-down (basics) are not events and don't count. Events with no area
  count under "No area" in the recap only.
- **This week** means the week so far, up to now; the average is the mean of the 6 full weeks
  before it.
- **Time of day:** morning 5:00–12:00, afternoon 12:00–17:00, evening 17:00–21:00, night
  21:00–5:00, by local wall time; an event's minutes go to the buckets they fall in.
- **A user with less than 2 full weeks of history** sees the sections with what exists and
  "Patterns appear after 2 weeks of your calendar" instead of patterns.

### Areas

- **Page:** `/areas` is the list (each row: color dot, name, one short count and one short meta
  line, like the prototype); `/areas/[id]` is the detail. On wide screens list and detail sit side
  by side as in the prototype; on mobile the list links to the detail page.
- **Detail, top to bottom:** name and color; the status line ("**Orbit:** …"); three stats (hours
  this week, weekly average, and one area-specific stat chosen by rule: the next upcoming item, or
  days since a habit was last done when it's slipping); Coming up (next 4 events and due tasks in
  the area, from now); then **only the sections that have something**: Habits, People, Checklist.
  A quiet "Add a habit / person / checklist item" row sits at the end. An empty area shows
  "Nothing planned." and the add row.
- **Status line:** templates filled with numbers, picked by rule in priority order (first that
  applies), for example:
  - a habit slipping: "{habit} last happened {N} days ago."
  - heavier than usual (≥ 1.5× average and ≥ 2h more): "Your heaviest {area} week in {N} weeks."
  - nothing for 2+ weeks with a non-zero average before: "Nothing in {area} for {N} weeks."
  - a habit kept for 3+ weeks: "{N} steady weeks of {habit}."
  - otherwise: "{H} this week, about your usual." (or no line when there's no history)
  Exact template set and thresholds are the plan's, but every template must make sense for any
  area.
- **Manage areas:** New area (name, color from the area palette); rename, recolor, archive from the
  detail page. Archived areas leave the list and pickers but keep their history (existing
  `archived_at`). New areas get kind `custom`; `kind` drives nothing in 6a.
- **Archived areas** (Claude's call): their habits and people leave Slipping, Goals and "Track it?";
  their past hours still show in Me's bars, trends and heatmap only when they have hours in the
  window shown, so the history stays honest.

### Habits

- Table `habits` (the reference `routines` module, reshaped): area, title, cadence, counting rule,
  active. Cadence is **N times a week** (1–14) or **every N days** (1–60). Counting: `events` (an
  event in the habit's area, optionally whose title contains a keyword, case-insensitive), or
  `checkoff`, or both. A check-off is a row in `habit_checkoffs` (habit, local date); at most one
  per habit per day.
- An event counts once toward one occurrence on its local start day; several matching events on one
  day count as one occurrence when the cadence is "every N days", and each counts when "N times a
  week".
- **A week's square** is filled when the target was met: for "N times a week", count ≥ N in that
  week; for "every N days", count ≥ ceil(7 / N) in that week (so "every 14 days" needs 1 a week;
  a known simplification, Claude's call). **Streak:** consecutive filled weeks ending with the last full week
  (this week adds to it once it's filled).
- **Slipping:** the expected gap is 7 / N days ("N times a week") or N days ("every N days"). A
  habit is slipping when days since its last occurrence exceed **twice** the expected gap
  (rounded up), or it has never happened and was created more than that long ago. Twice, so Orbit
  doesn't nag over one late day (Claude's call).
- **Add a habit:** title, area, cadence, counting (defaults: events in the area, no keyword).
  Edit, pause (inactive) and delete from the area page.
- **Check-offs** (Claude's call): a habit that counts check-offs has a "Done today" button on its
  row in the area page's Habits section and in its Slipping row; tapping it again removes today's
  check-off. Only today can be checked off in 6a (no back-filling); a check-off is dated the
  profile zone's local date.
- **There is no separate `goals` table in 6a:** Me's "Goals" are the active habits. The reference
  `goals` module and the parent spec's `goals` table stay unbuilt (Claude's call).
- **"Track it?" suggestion:** for an area with no habit covering it, when events whose normalized
  title repeats (same words, case-insensitive) happened in at least 4 of the last 6 full weeks,
  Orbit offers "You've done {title} {n} of the last 6 weeks. Track it?" on that area's page, with
  the cadence pre-filled from the typical weekly count. Yes creates the habit (keyword = that
  title); "Not now" hides that suggestion for good. Outcomes go to `suggestion_log` (kind
  `habit_track`, no title). Details (Claude's calls): only events are considered, not tasks; a
  normalized title is lowercased, punctuation stripped, spaces collapsed; a title is "covered" when
  any habit in that area would count those events (area match and keyword, if any, contained in the
  title); other repeating titles in the same area can still be offered; at most one suggestion per
  area shows at a time (the one with the most weeks).

### People

- Table `people`: area (usually Friends, but any area), name, cadence ("every N days", 1–90),
  optional `last_seen_on` set by hand.
- **Last seen** is the later of the hand-set date and the most recent past event (in any area)
  whose title contains the person's name as a whole word, case-insensitive. The next future such
  event shows as "Planned {day}".
- A person is **overdue** when days since last seen exceed their cadence; with no hand-set date
  and no matching event, it's measured from when the person was added, like habits. Overdue people show under
  Slipping on Today like habits.
- Names are personal content: never logged; matching happens in memory.

### Checklists

- Table `checklist_items`: area, text (1–500 chars), done, sort order. Add, check, uncheck, edit,
  delete, reorder. Done items stay, struck through, until cleared ("Clear done"). No dates; things
  that need a time are tasks.

### Slipping (Today side column)

- Below Due from Canvas, as in the prototype: each slipping habit and overdue person, most overdue
  first, at most 5. Row: area dot, title or name, "{N} days", and a button "Plan {day} {time}".
- **Plan** puts a block in the first free slot from now over the next 7 days, using the existing
  `findFreeSlot` (the same rules the Inbox uses, including meals, walks and protected time from
  Stage 5). The block is an Orbit event in the area titled with the habit's title, or with its
  keyword when the title doesn't contain it, so the block counts toward the habit (a person: "See
  {name}", which matches their name). It lasts the habit's typical length (median of its matching
  events, else 60 min; a person: 60 min). Toast with Undo; Undo deletes the new event, as creating
  an event from the editor does (the existing `addEvent` path). No free slot: the button reads "No
  free time this week" and is disabled.
- **Planned means not slipping** (Claude's call): a habit with a matching event, or a person with a
  name-matching event, in the next 7 days leaves Slipping, and the area page shows "Planned {day}"
  instead. A habit that counts only check-offs has no Plan button; its row offers "Done today".
- Logged to `suggestion_log` as `habit_slot` (accepted / dismissed), no title, only when the save
  started (Stage 5 precedent); Undo doesn't delete the log row, which is append-only. The log's
  `weekday` and `hour` are the slot's (for a dismissal, the slot that was offered). A migration
  extends the kind check to `habit_slot` and `habit_track`; `habit_track` rows use the weekday and
  hour the suggestion was answered (Claude's call: keeps the columns not-null). Rows have a dismiss
  (✕) that hides that row for today (stored like a notice dismissal).
- No duplicate From Orbit notice for slipping habits: the Slipping section is the one place.

### Me

One page, top to bottom (charts drawn with plain SVG/CSS in the prototype's style and area colors,
no chart library unless one proves necessary; every chart has a text alternative for screen
readers; the design must match the rest of the app):

1. **This week:** a lead sentence from templates ("Mostly {a} and {b} this week. {c} held steady.
   {d} and {e} got nothing."), then a horizontal bar per area (hours this week) with a marker at its
   6-week average. Areas with neither hours nor an average are left out.
2. **Last 8 weeks:** a small trend line per area (weekly hours), showing what's growing or fading.
3. **Goals:** one row per active habit: title, cadence, 8 squares (weeks, oldest left), streak.
4. **When you do things:** a heatmap, rows = areas with hours plus a last row "Tasks checked off"
   (from `completed_at`), columns = morning, afternoon, evening, night; shade = share of that row's
   total.
5. **Patterns:** the 3–5 strongest, each a sentence, an evidence line and a source line ("From 8
   weeks of your calendar", "From your tasks", "From what you said yes to"), and an optional
   one-tap action. Computed by a library of pattern rules; each rule returns nothing or a pattern
   with a strength score, and only patterns with enough evidence show. Rules for 6a (every one
   area-agnostic):
   - **Crowded out:** in the user's busiest weeks (top third by total hours), area X dropped below
     half its usual hours (needs ≥ 3 such weeks).
   - **Growing / fading:** an area's last 3 weeks vs the 3 before differ by ≥ 50% and ≥ 2h a week.
   - **Time-of-day habit:** ≥ 70% of an area's hours fall in one bucket (needs ≥ 5 events).
   - **Finishing time:** ≥ 60% of task check-offs fall in one bucket (needs ≥ 8 check-offs).
   - **Deadline closeness:** most tasks with a due date are checked off on the due day or the day
     before (needs ≥ 5; "N of your last M").
   - **People cadence:** average days between seeing a person vs their cadence.
   - **Late nights:** events ending after the routine's bedtime, count in the last 4 weeks.
   - **Skipped meals:** meals skipped this week (from `basic_overrides`), and the weekday they fall on
     most.
   - **What you say no to:** a suggestion kind always dismissed for slots on one weekday (from
     `suggestion_log`'s `weekday`, needs ≥ 3).
   Actions only where one is safe and obvious (e.g. "Protect a slot" → the same Plan as Slipping);
   most patterns have none.

### Data, privacy, deletion

- New tables, each with `owner_id … on delete cascade`, `created_at`, `updated_at`, and RLS `to
  authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid())`: `habits`,
  `habit_checkoffs`, `people`, `checklist_items`, plus a small store for permanently hidden "Track
  it?" suggestions. Child rows reference parents in the same owner (habit check-offs → habits; area
  references → `life_areas`); deleting an area is archive, so history stays.
- Export (`/api/export`) includes every new table. Delete account removes them (cascade), covered by
  the integration deletion test.
- Two-user RLS integration tests for every new table.
- Logs carry ids and error codes only.

## 5. Left to the builder

- Exact template wording beyond the examples, thresholds marked "e.g.", pattern strength scoring,
  and the order patterns break ties.
- Component structure, how the Areas list/detail layout collapses on mobile, chart sizes.
- Whether the "Track it?" hidden store is its own table or a column; whether `habits` reuses the
  reference `routines` domain types or replaces them.
- The palette for new areas (reuse existing area colors).

## 6. Testing

- Unit (fixed clock): hours merging and clipping, week boundaries with `weekStartsOn`, DST weeks
  (spring forward, fall back), a user zone different from the server's, end of month and year;
  squares, streaks and Slipping for both cadence kinds; people last seen (whole-word match, hand-set
  date later than events); each status template and pattern rule including "not enough evidence";
  "Track it?" detection.
- Component: Areas detail shows only non-empty sections; Me charts render with their text
  alternatives; Slipping rows and the disabled "No free time this week".
- Integration: two-user RLS for every new table; export and delete-account include them.
- E2E: add a habit on an area page, see it slip on Today, Plan it, Undo; Me shows this week's bars
  from seeded events; axe on Areas and Me.

## 7. Amendments to the parent spec

- §5 Areas: the per-area lists are People (any area) and Checklists; the Applications tracker is
  dropped (applications are tasks with due dates); Courses aren't a separate table (Coming up shows
  Canvas due items).
- §5 Me: adds 8-week trends and a time-of-day heatmap; patterns from events, tasks, basics and the
  suggestion log; enjoyment is out of v1 for now.
- §5 Settings: "Orbit noticed" routine suggestions move to Stage 6b.
- §8 Stage 6 is split into 6a (Areas, habits, Slipping, Me) and 6b (Ask Orbit, LLM adapter,
  routine suggestions).
