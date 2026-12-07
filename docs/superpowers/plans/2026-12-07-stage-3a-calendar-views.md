# Stage 3a: Calendar Views (read-only) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Today becomes the prototype's day timeline and Week its 7-day grid (plus a Month toggle),
showing synced Google and Canvas data read-only, browsable to any day, week or month, and
rendering even when nothing is connected.

**Architecture:**
- **Domain** (`src/modules/events/domain/`): Stage 2's `buildAgenda` evolves into `buildCalendar`
  (same filtering and dedupe rules, richer items, per-day buckets). New pure functions: day layout
  with lanes, day stats, the Week sentence, Month's "big" rule, the Now strip, and URL date parsing.
- **Application:** `getCalendar` replaces `getAgenda`. Pages load a local-date range through
  `loadCalendar` in `src/app/(app)/data.ts`.
- **Presentation:** Server Component pages compute layout with the domain functions and pass plain
  props to small client components (selection and the event panel, the moving now line, the Now
  strip). No new dependency.

**Tech Stack:** Next.js 16.4 App Router (Cache Components), React 19, Tailwind 4, Zod 4, Vitest 4
(unit + component), Playwright.

**Spec:** `docs/superpowers/specs/2026-12-07-stage-3-calendar-views-design.md` (approved), §2 3a,
§5.2, §5.3, §6, §8. Parent: `docs/superpowers/specs/2026-12-04-orbit-v1-design.md` (§5, §7.5–7.7).
Visual spec: `docs/design/prototype.html` (Today and Week tabs; CSS `.tl`, `.hr`, `.blk`,
`.nowline`, `.wcol`, `.wdue`, `.mc`).

## Global Constraints

**Layers** (`.claude/rules/architecture.md`)
- Pages and components never import infrastructure. They use `src/app/(app)/data.ts`.
- Domain is pure: no clock reads. Pages pass `now` (epoch ms) in. Client components read the clock
  only for the now line and Now strip.

**Time** (`.claude/rules/time.md`)
- Everything shows in the profile's `timeZone`, never the browser's or server's.
- Times follow `preferences.timeFormat` (`12h` → "9am", "12:30pm"; `24h` → "09:00", "12:30").
- Weeks start on `preferences.weekStartsOn`.
- Positions on the timeline are wall-clock minutes from local midnight in the profile zone.

**Values pinned by the spec**
- Today timeline: 1px per minute, from 08:00 to 24:00. If the day has a timed event starting
  before 08:00, it starts at that event's hour (floor).
- Week grid: the same hour range rule over the 7 days, at 0.6px per minute.
- Heavy day: planned ≥ 600 minutes (shown red). Open day: planned < 120 minutes. One constant each,
  in `layout.ts`.
- Big for Month: due items, all-day events, multi-day events, and titles matching
  `/\b(final|finals|exam|exams|midterm|interview|presentation|showcase|competition|flight)\b|\bopen$/i`.
  Up to 3 per day, then "N more".
- Google sync window: 56 days back, 182 days ahead of now (`sync.ts` constants, moved to the
  domain in Task 3).
- Due from Canvas on Today: items due from 7 days before the shown day through 7 days after it.
  Past ones say "Overdue" in red. *(Plan call, see Task 6: Canvas items can't be checked off until
  Stage 4, so "everything ever overdue" would list every past assignment.)*

**Copy** (verbatim)
- Empty calendar: "Nothing planned."
- Lock line in the panel: "Set by Google Calendar. Change it there." / "Set by Canvas. Change it
  there."
- Panel "From": "Google Calendar · <calendar name>", "Canvas".
- Month note: "Exams, deadlines and big events. Open a day for the rest."
- Sync window: "Google Calendar events before <date> aren't synced." / "Google Calendar events
  after <date> aren't synced." (`<date>` like "Feb 1"; with the year when it isn't this year).
- Week sentence examples: "Tuesday and Thursday are heavy. Sunday is open.", "Monday is heavy.",
  "Saturday and Sunday are open." Lists of three or more: "Monday, Tuesday and Thursday".
  No heavy and no open days: no line.
- Due row items: "Due: <title>"; overdue: "Missed: <title>" in red.
- Now strip: "Now <title> <Xh Ym> left" with a progress bar, or "Now Free until <time>"; then
  "Then <title> at <time>." or "Nothing else today."

**Privacy:** no titles, notes or locations in logs. Errors log ids and codes only.

**Look:** Classic tinted blocks (area color at low alpha, 3px left border in the area color),
warm-gray page, General Sans; match the prototype's CSS listed above. No "Leave at", no basics, no
"Not scheduled yet", no hover actions: those are later stages.

## Review Focus

1. **Daylight-saving days.** On the fall-back day an event at 1:30am (the second one) and on the
   spring-forward day an event at 3:00am must sit at their wall-clock position, and the day's
   free/planned numbers must not be off by an hour. Tests in Task 2.
2. **An event crossing midnight** (Fri 10pm to Sat 1am) shows on both days, clipped to each, and
   counts only its in-day minutes toward each day's planned time. Tests in Task 1 and Task 2.
3. **Hand-typed or stale URLs:** `/?date=nonsense`, `/?date=2026-02-30`, `/week?start=` on a
   Wednesday, `/week?view=month&month=2026-13`. Each falls back to today, or snaps to the week's
   first day, without an error page. Tests in Task 3.
4. **Five events at the same time** (a busy club night). Each gets a lane; none is hidden; the
   lane count is per overlapping cluster, not per day. Tests in Task 2.
5. **Browser in a different zone than the profile** (laptop set to Chicago, profile New York). The
   now line and Now strip use the profile zone. Test in Task 5.

---

### Task 1: Calendar read model

**Files:**
- Rename: `src/modules/events/domain/agenda.ts` → `src/modules/events/domain/calendar.ts`
- Modify: `src/modules/events/domain/index.ts`
- Rename: `tests/unit/domain/agenda.test.ts` → `tests/unit/domain/calendar.test.ts`

**Interfaces:**
- Consumes: `StoredEvent`, `StoredTask`, `CalendarSource`, `LifeArea`, `resolveAreaId`
  (unchanged from Stage 2).
- Produces:
  ```ts
  export type CalendarTiming =
    | { kind: "timed"; start: Instant; end: Instant }
    | { kind: "all_day"; startDate: LocalDate; endDate: LocalDate } // end exclusive
    | { kind: "due"; at: Instant | null; date: LocalDate };          // date = local due day
  export interface CalendarItem {
    key: string;               // "event:<id>" | "task:<id>"
    kind: "event" | "due";
    title: string;
    timing: CalendarTiming;
    lifeAreaId: LifeAreaId | null;
    source: "google" | "canvas";
    sourceName: string;        // the calendar's name; "Canvas" for Canvas
    location: string | null;
    notes: string | null;
    busy: boolean;
    overdue: boolean;          // due items only: due before `now` (open task)
  }
  export interface CalendarDay {
    date: LocalDate;
    allDay: CalendarItem[];    // all-day events touching the day
    timed: CalendarItem[];     // timed events touching the day, by start
    due: CalendarItem[];       // due items on the day: timed by `at`, then date-only
  }
  export function buildCalendar(input: {
    events: readonly StoredEvent[]; tasks: readonly StoredTask[];
    sources: readonly CalendarSource[]; areas: readonly LifeArea[];
    from: LocalDate; to: LocalDate; zone: TimeZoneId; now: Instant;
  }): CalendarDay[];
  ```
  `todayRange` and `weekRange` stay as they are. `buildAgenda`, `AgendaItem` and `AgendaDay` are
  removed once Task 8 removes their last users; until then keep `buildAgenda` as a thin wrapper
  over `buildCalendar` so the Stage 2 pages still compile.

- [ ] **Step 1: Move the tests** to `calendar.test.ts` and rewrite their expectations against
  `buildCalendar` (every existing case keeps its intent: zones and DST, iCalUID dedupe, included
  calendars, cancelled and done hidden, empty days present). Add:
  - `puts all-day, timed and due items in their own buckets`
  - `a timed event from Fri 22:00 to Sat 01:00 is in both days' timed lists`
  - `carries location, notes, busy and the calendar name; Canvas items say "Canvas"`
  - `marks an open task due before now as overdue, and one due later as not`
- [ ] **Step 2: Run** `pnpm test tests/unit/domain/calendar.test.ts`. Expected: FAIL
  (`buildCalendar` not defined).
- [ ] **Step 3: Implement `buildCalendar`** in `calendar.ts` by reshaping `buildAgenda`'s loop:
  same included/cancelled/dedupe rules, bucket by timing instead of ranking.
- [ ] **Step 4: Run** the same test. Expected: PASS. Then `pnpm typecheck`. Expected: clean.
- [ ] **Step 5: Commit** `refactor(events): calendar read model with per-day buckets`.

### Task 2: Day layout, stats, Month and the Now strip

**Files:**
- Create: `src/modules/events/domain/layout.ts`
- Modify: `src/modules/events/domain/index.ts`
- Test: `tests/unit/domain/layout.test.ts`

**Interfaces:**
- Consumes: `CalendarItem`, `CalendarDay` (Task 1); `zoneOffsetMs`, `localMidnightInstant`
  (shared domain).
- Produces:
  ```ts
  export const HEAVY_MINUTES = 600;
  export const OPEN_MINUTES = 120;
  export const DEFAULT_START_MINUTE = 480; // 08:00
  /** Wall-clock minutes since local midnight of `date` in `zone`, clamped to [0, 1440]. */
  export function minuteOfDay(at: Instant, date: LocalDate, zone: TimeZoneId): number;
  /** 480, or the hour (floor, in minutes) of the earliest timed start before 08:00 across `days`. */
  export function timelineStart(days: readonly CalendarDay[], zone: TimeZoneId): number;
  export interface PlacedBlock { item: CalendarItem; startMinute: number; endMinute: number;
    lane: number; lanes: number }
  /** Timed items of one day, clipped to the day, laid out in lanes per overlap cluster. */
  export function layoutDay(day: CalendarDay, zone: TimeZoneId): PlacedBlock[];
  export interface DayStats { plannedMinutes: number; freeMinutes: number; heavy: boolean;
    open: boolean }
  /** Planned = union of busy timed minutes in the day. Free = (1440 − start) − planned within it. */
  export function dayStats(day: CalendarDay, zone: TimeZoneId, start: number): DayStats;
  /** "Tuesday and Thursday are heavy. Sunday is open." or "" (copy rules in Global Constraints). */
  export function weekSentence(days: readonly { date: LocalDate; stats: DayStats }[]): string;
  /** Month: due, all-day, multi-day and BIG-title items of the day, in that order. */
  export function bigItems(day: CalendarDay): CalendarItem[];
  export type NowState =
    | { current: { title: string; end: Instant; progress: number }; next: NextUp | null }
    | { current: null; freeUntil: Instant | null; next: NextUp | null };
  export interface NextUp { title: string; start: Instant }
  /** The block under `nowMs` (busy timed items of today) and the next one starting after it. */
  export function nowState(day: CalendarDay, nowMs: number): NowState;
  ```
  Lanes follow the prototype's `lanes()` (sort by start, then longer first; first free lane; lane
  count per cluster). `minuteOfDay` uses wall-clock time: `(at + zoneOffset(at)) − (local midnight
  + zoneOffset(local midnight))` in minutes, so 09:00 is 540 on 23-, 24- and 25-hour days.

- [ ] **Step 1: Write the failing tests:**
  - `minuteOfDay puts 09:00 at 540 on spring-forward, fall-back and normal days (America/New_York)`
  - `the second 1:30am on the fall-back day sits at 90`
  - `timelineStart is 480 unless an event starts earlier; 6:45am gives 360`
  - `layoutDay clips Fri 22:00–Sat 01:00 to 1320–1440 on Friday and 0–60 on Saturday`
  - `layoutDay: five events at 7pm get lanes 0–4 of 5; a separate 9am event has 1 lane`
  - `dayStats counts overlapping busy events once and ignores free (busy=false) ones`
  - `dayStats: 10h planned is heavy, 1h59m is open, 2h is neither`
  - `weekSentence covers two heavy and one open, one heavy, three open, and none ("")`
  - `bigItems keeps a final, a multi-day trip, a due item; drops a lecture`
  - `nowState: inside a block gives title, end and progress; between blocks gives free until the
    next start; after the last gives next null`
- [ ] **Step 2: Run** `pnpm test tests/unit/domain/layout.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the functions in `layout.ts`.
- [ ] **Step 4: Run** the same test. Expected: PASS.
- [ ] **Step 5: Commit** `feat(events): day layout, stats, Month's big items and the Now state`.

### Task 3: Dates from the URL, and the sync window

**Files:**
- Create: `src/modules/events/domain/navigation.ts`
- Create: `src/modules/integrations/domain/sync-window.ts`
- Modify: `src/modules/integrations/application/sync.ts` (use the moved constants),
  `src/modules/events/domain/index.ts`, `src/modules/integrations/domain/index.ts`
- Test: `tests/unit/domain/navigation.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export function addDays(date: LocalDate, days: number): LocalDate;      // move from calendar.ts
  /** A valid ?date= or `today`. */
  export function parseDayParam(value: string | undefined, today: LocalDate): LocalDate;
  /** The first day of the week containing `date`. */
  export function weekStartOf(date: LocalDate, weekStartsOn: "monday" | "sunday"): LocalDate;
  /** A valid ?start= snapped to its week's first day, or this week's first day. */
  export function parseWeekParam(value: string | undefined, today: LocalDate,
    weekStartsOn: "monday" | "sunday"): LocalDate;
  /** A valid ?month=YYYY-MM as its first day, or today's month's first day. */
  export function parseMonthParam(value: string | undefined, today: LocalDate): LocalDate;
  /** Whole weeks covering the month, as [from, to) local dates. */
  export function monthGridRange(monthFirst: LocalDate,
    weekStartsOn: "monday" | "sunday"): { from: LocalDate; to: LocalDate };
  // integrations/domain/sync-window.ts
  export const GOOGLE_WINDOW_BACK_DAYS = 56;
  export const GOOGLE_WINDOW_AHEAD_DAYS = 182;
  /** Notes for a shown [from, to) that leaves Google's window around `now`; empty if inside. */
  export function syncWindowNotes(range: { from: LocalDate; to: LocalDate }, now: Instant,
    zone: TimeZoneId): { before: LocalDate | null; after: LocalDate | null };
  ```
- [ ] **Step 1: Write the failing tests:**
  - `parseDayParam accepts 2026-12-09; returns today for "nonsense", "2026-02-30" and undefined`
  - `parseWeekParam snaps a Wednesday to Monday (monday weeks) and to Sunday (sunday weeks)`
  - `parseMonthParam rejects 2026-13 and "12-2026"`
  - `monthGridRange for Feb 2027 starting Monday covers whole weeks`
  - `syncWindowNotes is empty inside the window; gives "after" 182 days ahead; gives "before"`
- [ ] **Step 2: Run** `pnpm test tests/unit/domain/navigation.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement**, and make `sync.ts` import the two constants instead of its own.
- [ ] **Step 4: Run** the test, then `pnpm test tests/unit/application`. Expected: PASS (sync
  behavior unchanged).
- [ ] **Step 5: Commit** `feat(events): URL dates for day, week and month; the Google sync window`.

### Task 4: `getCalendar` and `loadCalendar`

**Files:**
- Modify: `src/modules/integrations/application/views.ts` (add `getCalendar`; keep `getAgenda`
  until Task 8), `src/app/(app)/data.ts` (add `loadCalendar`)
- Test: `tests/unit/application/views.test.ts`

**Interfaces:**
- Consumes: `buildCalendar` (Task 1), `syncWindowNotes` (Task 3), the existing repositories.
- Produces:
  ```ts
  export interface CalendarView {
    days: CalendarDay[];
    areas: LifeArea[];
    googleConnected: boolean;
    windowNotes: { before: LocalDate | null; after: LocalDate | null }; // empty unless Google
  }
  export async function getCalendar(actor: Actor | null,
    range: { from: LocalDate; to: LocalDate }, now: Instant,
    deps: Pick<IntegrationDeps, "profiles" | "areas" | "connections" | "sources" | "items">,
  ): Promise<CalendarView>;
  // data.ts
  export async function loadCalendar(range: { from: LocalDate; to: LocalDate }, now: Instant):
    Promise<CalendarView>;
  ```
  Works with no connections (empty `days` buckets, `googleConnected: false`).
- [ ] **Step 1: Write the failing tests** (fakes from `integrations-fakes.ts`):
  - `returns empty days for the range with no connections`
  - `reads the profile-zone range; only included calendars`
  - `window notes appear only when Google is connected`
- [ ] **Step 2: Run** `pnpm test tests/unit/application/views.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `getCalendar` (from `getAgenda`'s body) and `loadCalendar`.
- [ ] **Step 4: Run** the test. Expected: PASS.
- [ ] **Step 5: Commit** `feat(calendar): getCalendar view for any local-date range`.

### Task 5: Shared calendar components

**Files:**
- Create: `src/components/calendar/format.ts` (move `formatTime` from `agenda-day.tsx`; add
  `formatClock(at, zone, fmt)` → "9am"/"12:30pm" or "09:00", `formatDuration(min)` → "1h 10m",
  `formatDayTitle(date)` → "Thursday, Dec 3")
- Create: `src/components/calendar/event-block.tsx`, `event-panel.tsx`, `now-line.tsx`,
  `now-strip.tsx`, `calendar-selection.tsx`
- Test: `tests/component/calendar-blocks.test.tsx`, `tests/component/now.test.tsx`

**Interfaces:**
- Consumes: `CalendarItem`, `PlacedBlock`, `nowState` (Tasks 1–2).
- Produces:
  - `EventBlock({ block, pxPerMinute, start, color, timeFormat, zone })`: a `<button>` absolutely
    placed at `(block.startMinute − start) × px`, height `(end − start) × px − 2`, lane width
    `100% / lanes`, left `lane × width`. Accessible name: "<title>, <9am> to <12:30pm>, <area
    name>". Short blocks (< 45 min) put title and time on one line, like `.blk.short`.
  - `CalendarSelection` (client): context holding the selected `CalendarItem | null`;
    `useSelectItem()`; Escape clears; focus returns to the block on close.
  - `EventPanel({ item, areaName, timeFormat, zone })`: read-only rows Day, Time, Area, Location,
    Notes, From, plus the lock line (copy above). Rows with no value are left out.
  - `NowLine({ start, pxPerMinute, zone, date })` (client): the Orbit mark plus a 2px ink line at
    the current minute; renders nothing when `date` isn't today in `zone`; updates every 60s.
  - `NowStrip({ day, zone, timeFormat })` (client): `nowState` rendered with the copy above;
    updates every 60s.
- [ ] **Step 1: Write the failing tests:**
  - `a block at 9:00–12:30 with start 480 sits at top 60 and height 208 (1px/min)`
  - `the block's accessible name has title, times and area`
  - `the panel for a Google event shows the lock line and "Google Calendar · Classes"`
  - `the panel leaves out empty Location and Notes`
  - `NowLine uses the profile zone: 15:20 UTC is 10:20 in New York (top 140 from 08:00), with the
    test's TZ set to America/Chicago` (fake timers, fixed `Date`)
  - `NowStrip says "Free until 2pm" between blocks and "Nothing else today." after the last`
- [ ] **Step 2: Run** `pnpm test tests/component`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement** the components; styles from the prototype's `.blk`, `.nowline`,
  `#nowbar`, `#detail`.
- [ ] **Step 4: Run** `pnpm test tests/component`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(calendar): event block, read-only panel, now line and Now strip`.

### Task 6: Today

**Files:**
- Modify: `src/app/(app)/page.tsx`
- Create: `src/components/calendar/day-timeline.tsx`, `all-day-row.tsx`, `due-list.tsx`,
  `day-nav.tsx`
- Test: `tests/component/today.test.tsx`

**Interfaces:**
- Consumes: Tasks 1–5.
- Produces: `/` reads `searchParams.date` through `parseDayParam`. It loads
  `loadCalendar({ from: date − 7, to: date + 8 }, now)`. The shown day is the bucket for `date`; the
  Due list comes from the `due` buckets of all 15 days.
  - Header: `formatDayTitle(date)`, "Xh planned", "Xh Ym free" (from
    `dayStats`), `DayNav` with ‹ / Today / › as links to `/?date=…` (Today disabled when shown).
  - `NowStrip` only when the shown day is today.
  - `DayTimeline`: hour lines from `timelineStart` to 24:00 labelled with `formatClock`, blocks
    from `layoutDay`, `NowLine`, and "Nothing planned." when the day has no items at all.
  - `AllDayRow` above the timeline when the day has all-day events.
  - Side column: "Due from Canvas" (`DueList`: title, area dot, "Overdue" in red or "Fri
    11:59pm"), hidden when Canvas isn't connected and there's nothing due; then the `EventPanel`
    for the selected item.
  - Window note under the header when `windowNotes` has a side.
  - On open, the timeline scrolls so the current time (today) or the first block (other days) is
    near the top.
- [ ] **Step 1: Write the failing tests:**
  - `renders hour lines from 8am to 11pm and "Nothing planned." for an empty day`
  - `an all-day event is in the all-day row, not on the timeline`
  - `the Due list marks a past item Overdue`
  - `clicking a block opens its read-only panel; Escape closes it`
- [ ] **Step 2: Run** `pnpm test tests/component/today.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** the page and components. Keep `export const instant = false`.
- [ ] **Step 4: Run** the test, then `pnpm dev` and open `/`, `/?date=<tomorrow>` and
  `/?date=nonsense`. Expected: the timeline; tomorrow without the Now strip; nonsense shows today.
- [ ] **Step 5: Commit** `feat(today): day timeline, Now strip, day browsing and Due from Canvas`.

### Task 7: Week and Month

**Files:**
- Modify: `src/app/(app)/week/page.tsx`
- Create: `src/components/calendar/week-grid.tsx`, `week-top-row.tsx`, `month-grid.tsx`,
  `week-nav.tsx`, `event-sheet.tsx`
- Test: `tests/component/week.test.tsx`

**Interfaces:**
- Consumes: Tasks 1–5.
- Produces: `/week` reads `start`, `view`, `month`.
  - **Week view:** `parseWeekParam`; `loadCalendar({ from: start, to: start + 7 }, now)`.
    - Header: the range ("Nov 30 – Dec 6"), `weekSentence`, a Week | Month toggle (links), and
      `WeekNav` (‹ / This week / ›).
    - Day headers: weekday + date (today's date in an ink circle), "Xh planned", red when heavy.
      Each day name links to `/?date=<that day>`.
    - `WeekTopRow`: all-day events, then "Due: <title>" / "Missed: <title>" (red) per day.
    - `WeekGrid`: hour labels from the week's `timelineStart` at 0.6px/min, one column per day
      with `layoutDay` blocks, `NowLine` in today's column.
    - Clicking a block opens `EventSheet`, a right-side sheet holding `EventPanel`.
  - **Month view:** `parseMonthParam`; `loadCalendar(monthGridRange(month, weekStartsOn), now)`.
    - The month name as the title, the Month note.
    - One cell per day: the date, up to 3 `bigItems` with area dots, then "N more"; days outside
      the month muted; today marked. A cell links to `/?date=<that day>`.
    - ‹ / › move by month (`/week?view=month&month=YYYY-MM`).
  - Window note under the header when needed, as on Today.
- [ ] **Step 1: Write the failing tests:**
  - `a Wednesday ?start= shows the week from Monday`
  - `a 10h day header is red and the sentence says it is heavy`
  - `the top row shows "Missed: …" for an overdue item`
  - `Month shows at most 3 big items per day, then "2 more"`
  - `a day name links to Today for that date`
- [ ] **Step 2: Run** `pnpm test tests/component/week.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** the page and components. Keep `export const instant = false`.
- [ ] **Step 4: Run** the test, then in `pnpm dev` open `/week`, `/week?start=<a Wednesday>`,
  `/week?view=month&month=2026-13`. Expected: grid; snapped week; this month.
- [ ] **Step 5: Commit** `feat(week): 7-day grid with Due row, any week, and the Month toggle`.

### Task 8: Remove the agenda, E2E, docs

**Files:**
- Delete: `src/components/agenda/`, `tests/component/agenda-list.test.tsx`
- Modify: `src/modules/events/domain/calendar.ts` (drop `buildAgenda`, `AgendaItem`, `AgendaDay`),
  `src/modules/integrations/application/views.ts` (drop `getAgenda`), `src/app/(app)/data.ts`
  (drop `loadAgenda`), `tests/unit/application/views.test.ts`,
  `tests/integration/integrations-repositories.test.ts` (any agenda reference)
- Modify: `tests/e2e/connections.spec.ts` (the two agenda tests now look at the calendar)
- Create: `tests/e2e/calendar.spec.ts`
- Modify: `docs/ARCHITECTURE.md` (the calendar read model and components)

**Interfaces:** none new.

- [ ] **Step 1: Write the E2E tests:**
  - `calendar.spec.ts`:
    - `with nothing connected, Today shows the timeline and "Nothing planned."`
    - `with nothing connected, Week shows 7 days`
    - `‹ and › move Today by a day and the URL follows; Back returns`
    - `Week › then a day name opens that day on Today`
    - `Month opens; a day opens Today for that date`
    - `/?date=nonsense shows today`
  - `connections.spec.ts`: the Canvas fixture's `EVENT_TODAY` is a block on Today's timeline
    (button named "<title>, 3pm to …"); `DUE_TODAY` is in "Due from Canvas"; on Week, today's
    column holds the event and the top row holds "Due: <DUE_TODAY>". Disconnecting removes them.
- [ ] **Step 2: Run** `pnpm test:e2e`. Expected: the old agenda assertions are gone and the new
  ones PASS. Fix anything that doesn't.
- [ ] **Step 3: Delete the agenda code** listed above; `grep -rn "Agenda\|agenda" src tests`
  returns nothing but history.
- [ ] **Step 4: Update** `docs/ARCHITECTURE.md`.
- [ ] **Step 5: Final verification.** Run: `pnpm check && pnpm test:integration && pnpm test:e2e
  && pnpm build`. Expected: all pass.
- [ ] **Step 6: Commit** `feat(calendar): replace the agenda; E2E for the calendar views; docs`.

**Manual check for the developer (after Task 8):** open Today and Week with Google and Canvas
connected, compare against `docs/design/prototype.html`, browse a few days and weeks, and open
Month. Then 3a is ready for its pull request.
