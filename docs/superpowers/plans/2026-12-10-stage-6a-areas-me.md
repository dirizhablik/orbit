# Stage 6a: Areas and Me — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Areas gets a real page per area (coming up, hours, a status line, habits, people, checklists), Today gets Slipping with a one-tap Plan, and Me shows where the student's time goes (this week vs normal, 8-week trends, goals, a time-of-day heatmap, patterns), all computed from the user's own data with nothing personal in the code.

**Architecture:** New `habits` module (replacing the unused reference `routines` module) and people/checklists in `life-areas`, each with a repository and RLS tables. A new pure `insights` domain module turns one `History` (8 full weeks plus this week and the next 7 days of calendar, tasks, habits, check-offs, people, meal overrides, the suggestion log and the routine) into area summaries, Slipping rows, Me's recap and patterns. `data.ts` loads the `History` per page view; nothing computed is stored.

**Tech Stack:** Next.js 16 App Router, React 19, Supabase Postgres + RLS, Zod, Vitest (unit, component/jsdom, integration), Playwright, plain SVG/CSS charts.

**Spec:** `docs/superpowers/specs/2026-12-10-stage-6a-areas-me-design.md` (binding; §4 is the contract). Parent: `docs/superpowers/specs/2026-12-04-orbit-v1-design.md`. Visual spec: `docs/design/prototype.html` (Areas `#areas`, `renderAreas`, `.arealist`, `.detail`, `.astats`, `.take`, `.rows.up`, `.ppl`; Me `#me`, `.recap`, `.bars`, `.rows.habit`, `.patterns`; Today `#slip`, `.rows.slip`; around lines 200–400, 540–600, 1060–1130, 1405–1425).

## Global Constraints

- Project rules win: `CLAUDE.md`, `.claude/rules/architecture.md` (domain pure, no `Date.now()`; components never import infrastructure; Zod at boundaries; adapters wired only in `data.ts`/`*-action.ts`/`actions.ts`/`route.ts`), `.claude/rules/privacy-security.md` (never log area names, habit titles, people's names, checklist text or event titles; IDs and error codes only; RLS + app-layer ownership), `.claude/rules/time.md` (IANA zones, half-open ranges, DST tests, fixed clock, profile zone ≠ machine zone).
- Never run `pnpm db:reset`. Apply migrations with `pnpm exec supabase migration up`, then `pnpm db:types`.
- No AI attribution in commit messages (no Co-Authored-By, no "Generated with").
- **No code names an area, an activity or a person.** Every template, rule and list works for any area. `kind` drives nothing.
- History window: the last 8 full weeks plus this week (so far, up to `now`), in the profile's zone, weeks starting on the profile's `weekStartsOn` (`"monday"` | `"sunday"`). Average = mean of the 6 full weeks before this week.
- Hours: timed calendar items with `kind: "event"` (all-day and due items excluded), clipped to each local day, per area; overlapping intervals in one area on one day merge. Cancelled occurrences are already dropped by the calendar; `busy: false` events count. Basics are not events. Items with no area count as "No area" in Me's recap only.
- Time-of-day buckets by local wall time: morning 300–720, afternoon 720–1020, evening 1020–1260, night 1260–300 (minutes of the day); a span's minutes split across the buckets they fall in.
- Habit cadence: `{ kind: "per_week", times: 1–14 }` or `{ kind: "every_days", days: 1–60 }`. Week target = `times`, or `ceil(7 / days)`. Expected gap = `7 / times` or `days`. Slipping when days since last occurrence > `ceil(2 × gap)`; no occurrence in the window → measure from the later of the window's start and the habit's `createdAt`. A matching event in the next 7 days → not slipping ("Planned <day>").
- People: `everyDays` 1–90; last seen = later of hand-set `lastSeenOn` and the latest past event whose title contains the name as a whole word, case-insensitive; no date at all → measured from `createdAt`; overdue when days since > `everyDays`.
- Fewer than 2 full weeks of history (the earliest event-bearing week is less than 2 full weeks ago, or there are no events): no patterns, show the empty line.
- Patterns have **no one-tap actions in 6a** (plan's call under the spec's "most patterns have none"): Slipping is the place to act.
- Charts: plain SVG/CSS, area colors, the prototype's quiet style and the app's existing tokens and type scale; every chart has a text alternative (a visually hidden table or list) read by screen readers. No chart library.
- Durations: `hoursText(minutes)`: under 60 → `"<m>m"`; else hours with at most one decimal, trailing `.0` dropped → `"27h"`, `"2.5h"`. `0` → `"0h"`.
- Copy, verbatim:
  - Headings: Areas detail "Coming up", "Habits", "People", "Checklist"; Today "Slipping"; Me "This week", "Last 8 weeks", "Goals", "When you do things", "Patterns"; Me subtitles "Compared with your usual week", "Each square is a week", "What Orbit noticed in your last 8 weeks".
  - Areas: "New area", "Add a habit", "Add a person", "Add a checklist item", "Clear done", "Nothing planned.", "Rename", "Color", "Archive area"; stat labels "this week", "weekly average"; status prefix "Orbit:".
  - Status templates (first that applies): "<habit> last happened <N> days ago." / "Your heaviest <area> week in <N> weeks." / "Nothing in <area> for <N> weeks." / "<N> steady weeks of <habit>." / "<H> this week, about your usual." / "<H> this week, <A> on average."
  - Cadence text: per_week 1 "Once a week", 2 "Twice a week", n "<n> times a week"; every_days 1 "Every day", 7 "Every week", 14 "Every 2 weeks", n "Every <n> days". Person: "Every <n> days. Last seen <N> days ago." / "… Last seen today." / "Planned <day>".
  - Habits: "Done today"; "Track it?" card "You've done <title> <n> of the last 6 weeks. Track it?" with "Track it" / "Not now".
  - Slipping row: "<N> days", button "Plan <day> <time>", disabled "No free time this week", dismiss labelled "Hide <title> for today"; toast "Scheduled: <title>, <day> <time>" with Undo (as the Inbox's).
  - Me lead: "Mostly <a> and <b> this week." / "Mostly <a> this week." + " <c> held steady." + " <d> got nothing."; no hours: "Nothing on your calendar this week yet."; patterns empty "Patterns appear after 2 weeks of your calendar."
  - Pattern sources: "From 8 weeks of your calendar", "From your tasks", "From your meals", "From your calendar and routine", "From what you said yes to".
- Day/time labels via the existing `dayLabel`/`whenText`/`formatClock` helpers (`src/components/tasks/format.ts`) in the profile zone.

## Review Focus

1. **A DST week in a profile zone different from the browser's** (profile New York, browser Tokyo, week of 2026-11-01): hours and buckets follow New York wall time; the fall-back week isn't double-counted or short. Pinned in Task 5.
2. **An event crossing midnight and crossing the week boundary** (Sun 23:00–Mon 01:00 with Monday weeks): one hour in each week, never counted twice. Pinned in Task 5.
3. **A brand-new user** (no events, no habits): Areas and Me render without NaN, "0 steady weeks" or empty charts with axes; the patterns empty line shows. Pinned in Tasks 7 and 12.
4. **A person's name inside another word** ("Al" vs "Algebra", "Sam" vs "Samuel"): no match; "Al's birthday" and "Dinner with al" match. Pinned in Task 6.
5. **An archived area or a paused habit**: its habits and people leave Slipping, Goals and "Track it?"; its past hours still show in Me only when non-zero. Pinned in Task 9.

---

### Task 1: Tables for habits, check-offs, people, checklists and hidden suggestions

**Files:**
- Create: `supabase/migrations/20261214000000_areas_me.sql`
- Modify: `src/infrastructure/db/database.types.ts` (regenerated)
- Test: `tests/integration/areas-me-rls.test.ts`

**Interfaces:**
- Produces tables (owner, RLS, `updated_at` trigger and least-privilege grants exactly as `20261212000000_autopilot.sql`; each with `unique (owner_id, id)` so children can reference parents in the same owner):
  - `habits (id uuid pk, owner_id, life_area_id uuid not null, title text 1–200, cadence_kind text check in ('per_week','every_days'), cadence_n int check: per_week 1–14, every_days 1–60, counting text check in ('events','checkoff','both'), keyword text null 1–200, active bool not null default true, created_at, updated_at, foreign key (owner_id, life_area_id) → life_areas (owner_id, id))` (add `unique (owner_id, id)` to `life_areas` in this migration if absent)
  - `habit_checkoffs (owner_id, habit_id uuid, date date, created_at, primary key (owner_id, habit_id, date), foreign key (owner_id, habit_id) → habits (owner_id, id) on delete cascade)`
  - `people (id uuid pk, owner_id, life_area_id uuid not null, name text 1–200, every_days int 1–90, last_seen_on date null, created_at, updated_at, fk (owner_id, life_area_id) → life_areas)`
  - `checklist_items (id uuid pk, owner_id, life_area_id uuid not null, text text 1–500, done bool not null default false, sort_order int ≥ 0, created_at, updated_at, fk (owner_id, life_area_id) → life_areas)`
  - `hidden_suggestions (owner_id, key text 1–300, created_at, primary key (owner_id, key))` (insert/select/delete only)
  - `suggestion_log.kind` check extended to `('meal_fix','snack','end_late','habit_slot','habit_track')`.

- [ ] **Step 1: Failing integration test** with the two-user helpers in `tests/integration/helpers.ts`, as `autopilot-rls.test.ts`: for each new table user A inserts; B's select returns none, B's update/delete affect 0 rows, B inserting with A's `owner_id` fails; a habit pointing at B's area fails; a check-off for B's habit fails; a second check-off for the same habit and date fails; a `habit_slot` log row inserts; deleting user A removes A's rows from every new table.
- [ ] **Step 2: Run** `pnpm test:integration tests/integration/areas-me-rls.test.ts`. Expected: FAIL (relation does not exist).
- [ ] **Step 3: Write the migration** (header comment with rollback), then `pnpm exec supabase migration up` and `pnpm db:types`.
- [ ] **Step 4: Run** the test file, then `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(db): tables for habits, check-offs, people, checklists and hidden suggestions`.

### Task 2: Manage areas

**Files:**
- Modify: `src/modules/life-areas/application/life-area-repository.ts`, `src/modules/life-areas/application/use-cases.ts`, `src/infrastructure/db/life-area-repository.ts`, `src/modules/life-areas/domain/life-area.ts` (palette export)
- Create: `src/app/(app)/areas/actions.ts`
- Test: `tests/unit/application/life-areas.test.ts`, `tests/integration/life-area-repository.test.ts` (extend or create)

**Interfaces:**
- Produces:
  - `AREA_PALETTE: readonly string[]` — the colors of the default area templates in `life-area.ts`, in order.
  - Repository: `insert(ownerId, area: { name; color; kind: "custom"; weight: 5; sortOrder }, now)`, `update(ownerId, id, fields: { name?; color? })`, `archive(ownerId, id, now)`.
  - Use cases: `createLifeArea(actor, input: unknown, deps): Promise<LifeArea>` (Zod: name 1–200 trimmed, color one of `AREA_PALETTE`; `sortOrder` = max + 1), `updateLifeArea(actor, input: unknown, deps)` (`{ id, name?, color? }`), `archiveLifeArea(actor, input: unknown, deps)` (`{ id }`). Unknown or another user's id → `DomainError` `not_found`.
  - Actions in `areas/actions.ts`: `createAreaAction`, `updateAreaAction`, `archiveAreaAction`, each `ActionResult<…>` like `settings/places-action.ts`, `revalidatePath("/areas")`.

- [ ] **Step 1: Failing tests:** create gives kind `custom`, the next sort order and a palette color; a color outside the palette is rejected; rename trims; archive sets `archivedAt` and `listLifeAreas` still returns it (callers filter); another user's area id → `not_found`; integration: insert/update/archive round-trip under RLS.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** and `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(areas): create, rename, recolor and archive areas`.

### Task 3: Habits and check-offs

**Files:**
- Create: `src/modules/habits/domain/habit.ts`, `src/modules/habits/domain/index.ts`, `src/modules/habits/application/ports.ts`, `src/modules/habits/application/use-cases.ts`, `src/modules/habits/application/index.ts`, `src/infrastructure/db/habit-repository.ts`
- Delete: `src/modules/routines/` (unused reference module); update `tests/unit/domain/schemas.test.ts` and `tests/unit/domain/entities.test.ts` to drop its cases
- Modify: `src/modules/shared/domain/ids.ts` (`HabitIdSchema` replacing `RoutineIdSchema`), `src/app/(app)/data.ts` (deps), `src/app/(app)/areas/actions.ts`
- Test: `tests/unit/domain/habit.test.ts`, `tests/unit/application/habits.test.ts`, `tests/integration/habit-repository.test.ts`

**Interfaces:**
- Produces:
  - `HabitCadenceSchema` = discriminated union `{ kind: "per_week"; times: 1–14 } | { kind: "every_days"; days: 1–60 }`; `HabitSchema` → `type Habit = { id: HabitId; lifeAreaId: LifeAreaId; title: string; cadence: HabitCadence; counting: "events" | "checkoff" | "both"; keyword: string | null; active: boolean; createdAt: Instant }`; `type HabitCheckoff = { habitId: HabitId; date: LocalDate }`.
  - `cadenceText(c: HabitCadence): string` (Global Constraints copy), `weekTarget(c): number`, `expectedGapDays(c): number`.
  - Port `HabitRepository`: `list(userId)`, `get(userId, id)`, `insert(userId, habit)`, `update(userId, id, fields)`, `remove(userId, id)`, `checkoffs(userId, range: { from; to })`, `addCheckoff(userId, habitId, date)`, `removeCheckoff(userId, habitId, date)`, `listAllCheckoffs(userId)`.
  - Use cases (`actor` first, `deps` last; ownership checked, area must be the user's and not archived for create): `createHabit(input: unknown)`, `updateHabit(input: unknown)` (title, cadence, counting, keyword, active), `deleteHabit({ id })`, `toggleCheckoff({ habitId }, now)` — today in the profile zone; adds when absent, removes when present; refused for a `counting: "events"` habit (`DomainError` `invalid`).
  - Actions in `areas/actions.ts`: `createHabitAction`, `updateHabitAction`, `deleteHabitAction`, `toggleCheckoffAction`.

- [ ] **Step 1: Failing tests:** cadence text for 1, 2, 3 times a week and every 1, 7, 14, 10 days; week target `per_week 3` = 3, `every_days 14` = 1, `every_days 3` = 3; expected gap `per_week 3` = 7/3; Zod rejects `times: 0`, `days: 61`, an empty title; a keyword is trimmed and an empty one becomes null; `toggleCheckoff` at 2026-03-08T04:30Z with profile New York stores 2026-03-07; twice removes it; on an events-only habit → `invalid`; a habit in another user's area → `not_found`; integration: CRUD and check-offs under RLS.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** and `pnpm check` and `pnpm test:integration`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(habits): habits with a cadence, counted from events or check-offs`.

### Task 4: People and checklists

**Files:**
- Create: `src/modules/life-areas/domain/person.ts`, `src/modules/life-areas/domain/checklist.ts`, `src/modules/life-areas/application/people.ts`, `src/modules/life-areas/application/checklist.ts`, `src/infrastructure/db/people-repository.ts`, `src/infrastructure/db/checklist-repository.ts`
- Modify: `src/modules/life-areas/domain/index.ts`, `src/modules/life-areas/application/life-area-repository.ts` (ports), `src/modules/shared/domain/ids.ts` (`PersonIdSchema`, `ChecklistItemIdSchema`), `src/app/(app)/data.ts`, `src/app/(app)/areas/actions.ts`
- Test: `tests/unit/application/people-checklist.test.ts`, `tests/integration/people-checklist-repository.test.ts`

**Interfaces:**
- Produces:
  - `type Person = { id: PersonId; lifeAreaId: LifeAreaId; name: string; everyDays: number; lastSeenOn: LocalDate | null; createdAt: Instant }`; `type ChecklistItem = { id: ChecklistItemId; lifeAreaId: LifeAreaId; text: string; done: boolean; sortOrder: number }`.
  - Ports `PeopleRepository` (`list`, `insert`, `update`, `remove`) and `ChecklistRepository` (`list`, `insert`, `update`, `remove`, `removeDone(userId, areaId)`, `reorder(userId, areaId, ids: ChecklistItemId[])`).
  - Use cases: `addPerson`, `updatePerson` (name, everyDays, lastSeenOn — not in the future), `removePerson`; `addChecklistItem` (appended last), `updateChecklistItem` (text, done), `removeChecklistItem`, `clearDone({ areaId })`, `reorderChecklist({ areaId, ids })` (ids must be exactly that area's items).
  - Actions with the same names + `Action` in `areas/actions.ts`.

- [ ] **Step 1: Failing tests:** a person needs a name and 1–90 days; `lastSeenOn` tomorrow (profile zone) is refused; a checklist item over 500 chars is refused; new items go last; `clearDone` removes only done items in that area; `reorderChecklist` with a missing or foreign id is refused; another user's area → `not_found`; integration round-trips under RLS.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** and `pnpm check` and `pnpm test:integration`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(areas): people to keep seeing and per-area checklists`.

### Task 5: Insights foundations: weeks, spans, hours, buckets

**Files:**
- Create: `src/modules/insights/domain/time.ts`, `src/modules/insights/domain/index.ts`
- Test: `tests/unit/domain/insights-time.test.ts`

**Interfaces:**
- Consumes: `CalendarDay`, `CalendarItem` (events domain); `LocalDate`, `Instant`, `TimeZoneId` and date helpers (shared domain).
- Produces:
  - `type Week = { start: LocalDate; end: LocalDate }` (end exclusive). `historyWeeks(today: LocalDate, weekStartsOn: "monday" | "sunday"): Week[]` — 9 weeks, oldest first, the last being the current week.
  - `type Span = { key: string; title: string; lifeAreaId: LifeAreaId | null; start: Instant; end: Instant; date: LocalDate }` — one per item per local day it touches, clipped to that day. `spansOf(days: readonly CalendarDay[], zone): Span[]` (timed `kind: "event"` items only).
  - `minutesByArea(spans, range: { from: LocalDate; to: LocalDate }, until: Instant): Map<LifeAreaId | null, number>` — per day per area, merge overlapping intervals, count only up to `until`.
  - `weeklyMinutes(spans, weeks, now): Array<Map<LifeAreaId | null, number>>` (one map per week).
  - `type Bucket = "morning" | "afternoon" | "evening" | "night"`; `bucketMinutes(spans, zone): Map<LifeAreaId | null, Record<Bucket, number>>`; `bucketOfInstant(at: Instant, zone): Bucket`.
  - `hoursText(minutes: number): string`.

- [ ] **Step 1: Failing tests:** `historyWeeks("2026-12-10", "monday")` → first `{ start: "2026-10-12", end: "2026-10-19" }`, last `{ start: "2026-12-07", end: "2026-12-14" }`; with `"sunday"` the last starts 2026-12-06; two overlapping 10:00–12:00 and 11:00–13:00 events in one area = 180 minutes, in two areas = 120 each; Review Focus 2: Sun 23:00–Mon 01:00 (New York, Monday weeks) gives 60 minutes to each week; Review Focus 1: profile New York, the fall-back week of 2026-11-01 with a daily 01:30–02:30 event counts 60 minutes every day, and bucket minutes use New York wall time while `process.env.TZ = "Asia/Tokyo"`; all-day and due items are ignored; this week counts only up to `now`; buckets: a 16:00–18:00 span → 60 afternoon + 60 evening, a 23:00–01:00 span → 120 night; `hoursText` 0 → "0h", 45 → "45m", 60 → "1h", 150 → "2.5h", 1620 → "27h".
- [ ] **Step 2: Run** `pnpm test tests/unit/domain/insights-time.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** with the shared zone helpers (`wallTimeToInstant`, `localDateAt`) as `planBasics` does; no `Date.now()`.
- [ ] **Step 4: Run** and `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(insights): weeks, hours per area and time of day from the calendar`.

### Task 6: Habit and people stats

**Files:**
- Create: `src/modules/insights/domain/habits.ts`, `src/modules/insights/domain/people.ts`
- Test: `tests/unit/domain/insights-habits.test.ts`, `tests/unit/domain/insights-people.test.ts`

**Interfaces:**
- Consumes: `Span`, `Week`, `historyWeeks` (Task 5); `Habit`, `HabitCheckoff`, `weekTarget`, `expectedGapDays` (Task 3); `Person` (Task 4).
- Produces:
  - `habitMatches(habit, span): boolean` — same area, and `keyword` (if any) contained in the title, case-insensitive; never for `counting: "checkoff"`.
  - `habitOccurrences(habit, spans, checkoffs): LocalDate[]` (sorted, one entry per occurrence): `per_week` — each matching span counts, plus each check-off on a day with no matching span; `every_days` — one per distinct day with a match or a check-off. A span split across midnight counts once, on its start day.
  - `habitSquares(habit, occurrences, weeks): Array<boolean | null>` — one per week; the current week is `true` once its target is met, else `null`.
  - `habitStreak(squares): number` — consecutive `true` ending at the last full week, plus one if the current week is `true`.
  - `habitSlipping(habit, occurrences, upcoming: readonly Span[], today: LocalDate, windowStart: LocalDate): { days: number } | null` — Global Constraints rule; `upcoming` = spans from now to 7 days ahead.
  - `typicalMinutes(habit, spans): number` — median minutes of matching spans rounded to 15, else 60.
  - `nameMatches(title: string, name: string): boolean` — whole word, case-insensitive, Unicode letters and digits as word characters.
  - `personLastSeen(person, pastSpans): LocalDate | null`, `personPlanned(person, upcoming): Span | null`, `personOverdue(person, lastSeen, today): { days: number } | null`.

- [ ] **Step 1: Failing tests:** gym `per_week 3` with events Mon, Mon, Wed → 3 occurrences and a filled square; `every_days 2` with two events on one day → 1; `counting: "both"` with an event and a check-off on one day counts once; keyword "run" matches "Morning Run", not "Gym"; check-off-only habits ignore events; squares for 8 full weeks + current; streak 0 when the last full week missed, 8 for all filled, 9 when the current week is filled too; slipping: `per_week 3` (gap 7/3, threshold 5) last 9 days ago → `{ days: 9 }`, 4 days ago → null; a matching event tomorrow → null; never happened, created 3 days ago → null, created 30 days ago (window start 63 days ago) → `{ days: 30 }`; `typicalMinutes` of 50, 70, 95 → 75; Review Focus 4: "Al" doesn't match "Algebra" or "Sam" "Samuel", matches "Al's birthday" and "Dinner with al"; last seen = the later of `lastSeenOn` and the latest past match; no date → overdue measured from `createdAt`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** and `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(insights): habit squares, streaks, slipping and when you last saw people`.

### Task 7: Status lines, the Me lead and "Track it?"

**Files:**
- Create: `src/modules/insights/domain/status.ts`, `src/modules/insights/domain/track.ts`
- Test: `tests/unit/domain/insights-status.test.ts`, `tests/unit/domain/insights-track.test.ts`

**Interfaces:**
- Produces:
  - `statusLine(input: { areaName: string; thisWeek: number; average: number; fullWeeks: number[] /* minutes, oldest first, 8 */; slipping: { title: string; days: number } | null; steady: { title: string; weeks: number } | null }): string | null` — first that applies: slipping; heaviest (thisWeek ≥ 1.5 × average and ≥ average + 120, `N` = weeks since a heavier one, all 8 → "8"); nothing for N ≥ 2 trailing full weeks with zero minutes when an earlier week had some (only when `thisWeek` is 0); steady when `weeks` ≥ 3; within ±25% of a non-zero average → "about your usual"; non-zero average → "<H> this week, <A> on average."; else null.
  - `meLead(rows: Array<{ name: string; thisWeek: number; average: number }>): string` — top two by `thisWeek` (> 0); "held steady": average ≥ 60 and within ±25%, not already named, at most 2; "got nothing": average ≥ 60 and `thisWeek` 0, at most 2; names joined with " and "; none at all → "Nothing on your calendar this week yet."
  - `normalizeTitle(title): string` (lowercase, punctuation stripped, spaces collapsed); `trackSuggestion(input: { areaId; spans; weeks; habits: readonly Habit[]; hidden: ReadonlySet<string> }): { key: string; title: string; weeks: number; perWeek: number } | null` — titles (normalized) with matching events in ≥ 4 of the last 6 full weeks, not covered by any active habit of the area (`habitMatches` on a span with that title), key `"track:" + areaId + ":" + normalized` not hidden; the one with the most weeks (tie: more events); `title` = the most common original spelling; `perWeek` = median weekly count over the weeks it occurred, at least 1.

- [ ] **Step 1: Failing tests:** each status template with exact strings (e.g. "Gym last happened 9 days ago.", "Your heaviest School week in 6 weeks.", "Nothing in Guitar for 3 weeks.", "6 steady weeks of Taekwondo.", "5h this week, about your usual.", "2h this week, 5h on average."); Review Focus 3: all zeros and no history → null; `meLead` → "Mostly School and Dance this week. Taekwondo held steady. Gym and Friends got nothing."; one area → "Mostly School this week."; no hours → "Nothing on your calendar this week yet."; track: "Practice" in 5 of 6 weeks, area with no habits → suggested with `weeks: 5`; covered by a habit with keyword "practice" → null; 3 of 6 weeks → null; hidden key → null; "practice!" and "Practice" normalize together.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Template strings come only from Global Constraints; no area-specific wording.
- [ ] **Step 4: Run** and `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(insights): area status lines, the weekly lead and "Track it?"`.

### Task 8: Patterns

**Files:**
- Create: `src/modules/insights/domain/patterns.ts`
- Test: `tests/unit/domain/insights-patterns.test.ts`

**Interfaces:**
- Consumes: Tasks 5–7; `Task` (tasks domain: `due`, `completedAt`); `BasicOverride` and `Routine`/`bedMinute` (basics domain). The domain may not import application types, so the log comes in as `type LogEntry = { kind: string; weekday: number; outcome: "accepted" | "dismissed" | "ignored" }`, defined in `patterns.ts` (the application maps `SuggestionLogRow` to it).
- Produces:
  - `type Pattern = { id: string; text: string; evidence: string; source: string; strength: number }`.
  - `type PatternInput = { zone; today: LocalDate; now: Instant; weeks: Week[]; spans: Span[]; areas: ReadonlyArray<{ id: LifeAreaId; name: string }>; completed: readonly Task[]; people: readonly Person[]; routine: Routine; overrides: readonly BasicOverride[]; log: readonly LogEntry[] }`.
  - `patternsFor(input: PatternInput): Pattern[]` — runs every rule, drops nulls, sorts by `strength` desc then `id`, returns at most 5; returns `[]` when history is under 2 full weeks.
  - Rules (ids, text, evidence, source; strength = share or ratio in 0–1 so they compare):
    - `crowded:<area>` — busiest third of full weeks (≥ 3 weeks), area under half its average in each: "In your busiest weeks, <area> drops to almost nothing." / "<k> of your <n> busiest weeks had under half your usual <area> hours." / "From 8 weeks of your calendar".
    - `trend:<area>` — last 3 full weeks vs the 3 before differ ≥ 50% and ≥ 120 min/week: "<area> is growing: <a> a week lately, up from <b>." or "<area> is fading: <a> a week lately, down from <b>." / "Last 3 weeks compared with the 3 before." / calendar source.
    - `when:<area>` — ≥ 70% of an area's minutes in one bucket, ≥ 5 spans: "You do most of your <area> <bucket phrase>." / "<p>% of your <area> hours in the last 8 weeks." / calendar source. Bucket phrases: "in the morning", "in the afternoon", "in the evening", "at night".
    - `finish` — ≥ 60% of ≥ 8 check-offs in one bucket: "You check off most tasks <bucket phrase>." / "<k> of your last <n> check-offs." / "From your tasks".
    - `deadline` — ≥ 5 completed tasks with a due date, majority done on the due day or the day before: "You finish tasks close to their deadline." / "<k> of your last <n> were done on the due day or the day before." / "From your tasks".
    - `person:<id>` — ≥ 3 sightings: "You see <name> about every <a> days." / "You wanted every <c>." / "From 8 weeks of your calendar".
    - `late` — ≥ 2 nights in the last 4 weeks with an event ending after `bedMinute(routine)`: "<n> nights in the last 4 weeks ran past your bedtime." / "Latest: <weekday>, until <time>." / "From your calendar and routine".
    - `meals` — ≥ 2 skipped meals this week: "You skipped <n> meals this week." / "Most often on <weekday>s." (omit when no weekday repeats) / "From your meals".
    - `no:<kind>:<weekday>` — ≥ 3 `dismissed` and 0 `accepted` for one kind on one slot weekday: "You turn down <noun> suggestions for <weekday>s." / "<n> of <n> times." / "From what you said yes to". Nouns: `habit_slot` "habit", `meal_fix` "meal", `snack` "snack", `end_late` "end-early", `habit_track` excluded.

- [ ] **Step 1: Failing tests:** one fixture per rule that fires with the exact text and one just under its threshold that doesn't; Review Focus 3: a user with 1 week of history → `[]`; at most 5 returned, strongest first; no rule's text contains anything but area names, a person's name, numbers, weekday and time words (assert against a fixture whose areas are named "Alpha" and "Beta").
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** and `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(insights): patterns from the calendar, tasks, meals and answers`.

### Task 9: History and the page summaries

**Files:**
- Create: `src/modules/insights/domain/summaries.ts`, `src/modules/insights/application/history.ts`, `src/modules/insights/application/index.ts`
- Modify: `src/modules/tasks/application/task-repository.ts` + `src/infrastructure/db/task-repository.ts` (`listCompletedSince(ownerId, since: Instant): Promise<Task[]>`), `src/modules/basics/application/ports.ts` + `src/infrastructure/db/basics-repository.ts` (`log.listSince(userId, since: LocalDate)`), `src/app/(app)/data.ts` (`loadAreas(areaId: LifeAreaId | null)`, `loadMe()`, `loadSlipping()`)
- Test: `tests/unit/domain/insights-summaries.test.ts`, `tests/integration/insights-history.test.ts`

**Interfaces:**
- Produces:
  - `type History = { zone; weekStartsOn; now: Instant; today: LocalDate; weeks: Week[]; past: Span[] /* window start → now */; upcoming: Span[] /* now → +7 days */; days: CalendarDay[] /* window + 14 days ahead, for Coming up and busy ranges */; areas: LifeArea[]; habits: Habit[]; checkoffs: HabitCheckoff[]; people: Person[]; checklist: ChecklistItem[]; completed: Task[]; open: Task[]; routine: Routine; overrides: BasicOverride[]; log: LogEntry[]; hidden: Set<string>; busy: InstantRange[]; slotEnd: number }`.
  - `loadHistory(actor, now, deps): Promise<History>` (application) — one `calendarDays` call (the helper `getTaskList` uses) for `[weeks[0].start, today + 15)`, other reads in parallel; `busy` = `busyRanges(days)` + `basicsBusy(days, ctx, zone, now)` with `ctx` from `getBasicsContext` over today → +8 days, and `slotEnd` = `slotEndMinute(ctx.routine)`, exactly as `getTaskList` builds them; `log` mapped to `LogEntry`.
  - Pure summaries (archived areas' habits and people excluded everywhere; inactive habits excluded from Slipping, Goals and "Track it?"):
    - `type AreaNote = { kind: "slipping"; title: string; days: number } | { kind: "next"; title: string; item: CalendarItem } | null` (domain returns data; components format it with `whenText` and the copy).
    - `areaList(h): Array<{ area: LifeArea; thisWeek: number; note: AreaNote }>` (unarchived, by sort order; note = the most overdue slipping habit or person, else the next upcoming item, else null; shown as "<title>, <N> days" or "<title>, <whenText>").
    - `areaDetail(h, areaId): { area; status: string | null; thisWeek; average; third: AreaNote; comingUp: CalendarItem[] /* ≤ 4, from now, events and due items */; habits: Array<{ habit; cadence: string; lastDays: number | null; planned: Span | null; checkedToday: boolean; squares }>; people: Array<{ person; meta: string; planned: Span | null }>; checklist: ChecklistItem[]; track: ReturnType<typeof trackSuggestion> }` — `third` uses the same rule as the list's note; the component shows slipping as value "<N> days" / label "since <title>", next as value `whenText` / label `<title>`.
    - `slippingRows(h): Array<{ id: string /* "slip:habit:<id>" | "slip:person:<id>" */; title: string; areaId; days: number; minutes: number; checkoffOnly: boolean; slot: Instant | null }>` — most overdue first, at most 5; slots from `assignSlots` (planning domain) over `h.busy` with `endMinute: h.slotEnd` and each row's `minutes` (`typicalMinutes`, a person 60), kept only when within 7 days of now; check-off-only habits get no slot. Title: the habit's title, or its keyword when the title doesn't contain it (case-insensitive), so the planned block counts; a person "See <name>".
    - `meSummary(h): { lead: string; bars: Array<{ areaId: LifeAreaId | null; name; color; thisWeek; average }>; trends: Array<{ areaId; name; color; weekly: number[] /* 8 full weeks */ }>; goals: Array<{ habit; cadence; squares; streak }>; heat: Array<{ label: string; color: string | null; buckets: Record<Bucket, number> }> /* areas then "Tasks checked off" */; patterns: Pattern[]; enoughHistory: boolean }` — areas with neither hours nor average left out; archived areas only when non-zero in what's shown; "No area" bar only when non-zero.
  - Loaders return these plus the profile's `timeFormat`; `loadSlipping` also returns the day's dismissed ids (rows hidden when dismissed).

- [ ] **Step 1: Failing tests:** summaries over a hand-built `History`: Review Focus 5 — an archived area's habit and person are absent from `slippingRows`, `goals` and `track`, while its 3h last week still shows in `trends`; a paused habit is absent from Slipping and Goals; two slipping habits get different slots; a slot 9 days out becomes null; a habit "Cardio" with keyword "run" plans a block titled "run" (the keyword as typed), while "Morning run" with keyword "run" keeps "Morning run"; `third` for a slipping area is `{ kind: "slipping", title: "Gym", days: 9 }`; `comingUp` holds at most 4 items, none before now; integration: `loadHistory` for a seeded user returns past spans only for that user and the completed task from last week.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** and `pnpm check` and `pnpm test:integration`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(insights): load one history and summarize it for Areas, Today and Me`.

### Task 10: The Areas pages

**Files:**
- Create: `src/app/(app)/areas/[id]/page.tsx`, `src/components/areas/area-list.tsx`, `src/components/areas/area-detail.tsx`, `src/components/areas/habit-section.tsx`, `src/components/areas/people-section.tsx`, `src/components/areas/checklist-section.tsx`, `src/components/areas/add-row.tsx`, `src/components/areas/area-forms.tsx` (new area, rename/color, habit and person dialogs), `src/components/areas/track-card.tsx`
- Modify: `src/app/(app)/areas/page.tsx`, `src/app/(app)/areas/actions.ts` (`answerTrackAction({ key, accept, areaId, title, perWeek })`: accept → creates the habit with `keyword` = title and `per_week perWeek`; either answer → hides the key; logs `habit_track` with weekday and hour of now in the profile zone)
- Test: `tests/component/areas.test.tsx`

**Interfaces:**
- Consumes: `loadAreas`, `areaList`, `areaDetail` (Task 9); actions from Tasks 2–4.
- Produces: `/areas` shows the list and, on `lg` and wider, the first area's detail beside it; `/areas/[id]` shows list + detail on `lg`, and on smaller screens only the detail with a back link to `/areas`. An archived or unknown id → `notFound()`.

- [ ] **Step 1: Failing component tests:** the detail shows "Orbit: <status>", the stats "this week" / "weekly average" and the third stat; Coming up lists items, or "Nothing planned." when empty; an area with no habits, people or checklist items shows none of those headings, only the add row ("Add a habit", "Add a person", "Add a checklist item"); a habit row shows its cadence text, squares, "Planned Sun" when planned, and "Done today" only for check-off habits (pressed state when checked); a person row reads "Every 7 days. Last seen 19 days ago."; a habit's menu offers edit, pause and delete, and a person's offers edit and remove, each calling its action; checking a checklist item calls the action and strikes it through; "Move up" / "Move down" on an item call `reorderChecklistAction` with the new order; "Clear done" removes done items; the "Track it?" card reads "You've done Practice 5 of the last 6 weeks. Track it?" and "Track it" calls `answerTrackAction` with `accept: true`; "New area" opens a form with a name and the palette swatches; rename, color and "Archive area" call their actions; failed saves revert with the existing error toast; axe has no violations on the list and detail.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** in the prototype's Areas look (`.arealist`, `.detail`, `.take`, `.astats`, `.rows.up`, `.ppl`), using the app's existing `Button`, `Dialog`, tokens and list row styles so it matches Inbox and Settings.
- [ ] **Step 4: Run** and `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(areas): area pages with coming up, status, habits, people and checklists`.

### Task 11: Slipping on Today

**Files:**
- Create: `src/components/calendar/slipping-list.tsx`
- Modify: `src/app/(app)/page.tsx` (load `loadSlipping()` for today only), `src/components/calendar/today-view.tsx` (a "Slipping" section below Due from Canvas, shown only when there are rows), `src/app/(app)/notice-action.ts` (`logSuggestionAction` accepts `habit_slot`)
- Test: `tests/component/slipping.test.tsx`

**Interfaces:**
- Consumes: `slippingRows` via `loadSlipping` (Task 9); `Editor.addEvent(input, text)` (Stage 5, Undo deletes the new event); `dismissNoticeAction({ id, date })`, `logSuggestionAction({ kind, areaId, at, outcome })`; `toggleCheckoffAction` (Task 3).
- Produces: a row = area dot, title, "<N> days", and "Plan <day> <time>" → `addEvent({ title, timing: { kind: "timed", start: slot, end: slot + minutes }, lifeAreaId: areaId, location: null, meetingLink: null, notes: null, busy: true }, "Scheduled: <title>, <day> <time>")`, then logs `habit_slot` `accepted` at the slot; the row hides at once. No slot → disabled "No free time this week". Check-off-only habit → "Done today". The ✕ ("Hide <title> for today") dismisses `row.id` for today and logs `habit_slot` `dismissed` at the slot (when there is one); the row hides at once.

- [ ] **Step 1: Failing component tests:** rows render most overdue first with "9 days"; Plan calls `addEvent` with the habit's area, the slot and its typical length, and the toast text "Scheduled: Gym, Sun 9:30am"; the log call carries no title; a null slot shows the disabled "No free time this week"; a check-off-only row shows "Done today" and calls `toggleCheckoffAction`; ✕ calls `dismissNoticeAction` with `slip:habit:<id>`; no rows → no "Slipping" heading.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** in the prototype's `.rows.slip` look, matching the side column's other sections.
- [ ] **Step 4: Run** and `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(today): Slipping habits and people with a one-tap plan`.

### Task 12: Me

**Files:**
- Create: `src/components/me/week-bars.tsx`, `src/components/me/trend-lines.tsx`, `src/components/me/goal-squares.tsx`, `src/components/me/time-heatmap.tsx`, `src/components/me/pattern-list.tsx`
- Modify: `src/app/(app)/me/page.tsx` (`loadMe()`, `connection()` as Areas does)
- Test: `tests/component/me.test.tsx`

**Interfaces:**
- Consumes: `meSummary` via `loadMe` (Task 9); `hoursText` (Task 5); `cadenceText` (Task 3).
- Produces: the page in order: "This week" (lead + bars with an average marker, subtitle "Compared with your usual week"), "Last 8 weeks" (one small SVG line per area), "Goals" (subtitle "Each square is a week"; rows of 8 squares + the current week, streak), "When you do things" (rows × the four buckets, shade = share of the row), "Patterns" (subtitle "What Orbit noticed in your last 8 weeks"; sentence, evidence, source line).

- [ ] **Step 1: Failing component tests:** the lead text renders; each bar has an accessible text alternative like "School: 27h this week, usual 19h"; trend lines expose "School, last 8 weeks: 12h, 14h, …"; goal squares expose "Gym: met 5 of the last 8 weeks, streak 2"; the heatmap has a visually hidden table with the four bucket headers; Review Focus 3: an empty summary renders "Nothing on your calendar this week yet.", no Goals rows, no trend axes and "Patterns appear after 2 weeks of your calendar."; patterns list sentence, evidence and source; axe has no violations.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** in the prototype's Me look (`.recap`, `.bars`, `.rows.habit`, `.patterns`) with the app's tokens; SVGs are `aria-hidden` with the text alternatives beside them; respects reduced motion (no animation needed).
- [ ] **Step 4: Run** and `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(me): this week, trends, goals, when you do things, and patterns`.

### Task 13: Export, end-to-end and docs

**Files:**
- Modify: `src/modules/profile/application/account-use-cases.ts` (export habits, check-offs, people, checklist items, hidden suggestions), `src/app/(app)/data.ts` (export deps), `tests/integration/account.test.ts`, `docs/TESTING.md`, `docs/superpowers/specs/2026-12-04-orbit-v1-design.md` (§7 amendments from the 6a spec)
- Create: `tests/e2e/areas-me.spec.ts`

- [ ] **Step 1: Failing tests:** integration: the export holds the five new collections for the user only; deleting the account removes them. E2E (desktop and mobile; `timezoneId: "Asia/Tokyo"`, profile New York via `signInInNewYork`; day-relative expectations computed in New York as `tests/e2e/tasks.spec.ts` does):
  - On an area page, add a habit "Gym", 3 times a week; with no matching events and the habit created via the admin client 10 days ago, Today shows it under "Slipping" with "Plan …"; Plan → toast "Scheduled: Gym, …" → the block is on the timeline → Undo removes it.
  - Seeded events in two areas last week and this week → Me's "This week" bars show both areas' hours.
  - Add, check and "Clear done" a checklist item; it survives a reload until cleared.
  - Axe has no violations on `/areas`, an area page and `/me` with seeded data.
- [ ] **Step 2: Run** `pnpm test:e2e tests/e2e/areas-me.spec.ts`. Expected: FAIL, then implement the export and fix what the run finds.
- [ ] **Step 3: Docs:** TESTING.md lists the new suites; the parent spec gets the 6a spec's §7 amendments.
- [ ] **Step 4: Run** `pnpm check`, then `pnpm test:integration`, then `pnpm test:e2e` (one at a time). Expected: all PASS.
- [ ] **Step 5: Commit** `test(e2e): areas, slipping and me; export and docs for Stage 6a`.
