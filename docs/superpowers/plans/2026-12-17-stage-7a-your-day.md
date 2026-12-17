# Stage 7a: your day, sleep, and time that doesn't count — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The day comes from the user's routine, sleep is a planned basic like meals, and each area can be switched to not count toward the day.

**Architecture:** Pure domain functions in `basics/domain` (sleep nights, off hours), `events/domain`
(counting, day stats) and `insights/domain` (load totals, like-with-like averages); one migration for
`life_areas.counts` and one for `sleep_overrides`; sleep joins `Basic` so the views, `basicsBusy`
and notices pick it up the way they pick up meals.

**Tech Stack:** Next.js 16 (App Router), TypeScript, Zod, Supabase (Postgres + RLS), Vitest
(unit/component/integration), Playwright.

**Spec:** `docs/superpowers/specs/2026-12-17-stage-7a-your-day-design.md` (read it first; every task
implicitly includes its Goals, Anti-goals and "my call" decisions).

## Global Constraints

- Layers per `.claude/rules/architecture.md`: domain is pure (no I/O, no `Date.now()`); pages and
  components never import `src/infrastructure`.
- Time per `.claude/rules/time.md`: wall-clock minutes vs instants never mixed; time tests cover
  spring-forward, fall-back, month end, year end, and a user zone ≠ server zone, with a fixed clock.
- Never `pnpm db:reset` / `supabase db reset`. Apply migrations with `pnpm exec supabase migration up`,
  then `pnpm db:types`. The local DB holds the developer's real data.
- Never log or send titles; sleep's `after`/`before` titles stay in the browser and notices only,
  never to the AI provider.
- Commits: no Claude attribution, no `Co-Authored-By`.
- No `540`, `1320`, `13 * 60`, `17 * 60` or `480` day-window constants may remain in domain code
  (`DEFAULT_ROUTINE` values excepted).
- Copy, verbatim from the spec: switch **Count toward my day**; hint *"Off: its events still show and
  keep their time, but don't fill your day or Me."*; Me line `Not counted: Sleep 56h`; short night
  *"Thursday night: about 5h of sleep. The party ends at 1:00 and Class starts at 8:00."* (shape);
  early start *"Early start Friday: aim for bed at 22:00."* (shape); card button
  **Back to Orbit's time**.

## Review Focus

1. **Night shift (up 15:00, bed 07:00):** sleep sits mid-day, suggestions land 00:00–06:00, the timeline
   starts at 00:00. Pinned in Tasks 3, 4 and 8.
2. **Bed after midnight (bed 01:00):** the night belongs to the evening's date; wind-down 00:00–01:00
   shows on the next day; nothing double-counts. Pinned in Task 3.
3. **DST nights:** a night across spring-forward is 1h shorter in real time but not "short" (compare
   wall-clock lengths); fall-back is not "long". Pinned in Task 3.
4. **An area switched off but the event also has a counting area:** still counts (spec §5). Pinned in
   Task 1.
5. **Days with no basics computed** (beyond the overrides range, e.g. day 10 of the slot finder): the
   usual night must still block suggestions through off hours. Pinned in Task 4.

---

### Task 1: `counts` on areas, and one rule for what counts

**Files:**
- Create: `supabase/migrations/20261218000000_area_counts.sql`
- Create: `src/modules/events/domain/counts.ts` (+ export from `src/modules/events/domain/index.ts`)
- Modify: `src/modules/life-areas/domain/life-area.ts` (schema), `src/infrastructure/db/mappers.ts`
  (`lifeAreaFromRow`), `src/infrastructure/db/life-area-repository.ts` (update writes `counts`),
  `src/modules/life-areas/application/use-cases.ts` (`UpdateInput`),
  `src/infrastructure/db/database.types.ts` (regenerated)
- Test: `tests/unit/domain/counts.test.ts`, `tests/integration/life-area-repository.test.ts`,
  `tests/unit/application/` life-area use-case test (whichever file covers `updateLifeArea`)

**Interfaces:**
- Produces: `LifeArea.counts: boolean`;
  `countsTowardDay(item: Pick<CalendarItem, "kind" | "busy" | "lifeAreaId" | "alsoLifeAreaId">, off: ReadonlySet<LifeAreaId>): boolean`;
  `offAreas(areas: readonly LifeArea[]): Set<LifeAreaId>` (ids with `counts === false`);
  `updateLifeArea` accepts `{ id, counts?: boolean }`.

- [ ] **Step 1: Write the failing unit test** `counts.test.ts`:
  - free event (`busy: false`) → `false`
  - busy, no area → `true`
  - busy, main off, no also → `false`
  - busy, main off, also on → `true`; main on, also off → `true`; both off → `false`
  - a task block (`kind: "task"`, busy) in an off area → `true` (tasks count, spec §5)
- [ ] **Step 2: Run** `pnpm exec vitest run --project unit tests/unit/domain/counts.test.ts` → FAIL (module missing).
- [ ] **Step 3: Implement** `counts.ts` and `offAreas`.
- [ ] **Step 4: Run it** → PASS.
- [ ] **Step 5: Migration**: `alter table public.life_areas add column counts boolean not null default true;`
  with a rollback comment like earlier migrations. Apply with `pnpm exec supabase migration up`, then
  `pnpm db:types`. Add `counts: z.boolean()` to `LifeAreaSchema`, map `row.counts`, accept
  `counts: z.boolean().optional()` in `UpdateInput`, write it in the repository's `update`.
  `createLifeArea` and the seeded templates rely on the column default.
- [ ] **Step 6: Tests**: integration — updating `{ counts: false }` round-trips and another user can't
  (RLS, follow the existing life-area repository test); application — `updateLifeArea({ id, counts: "no" })`
  throws `validation_failed`. Run `pnpm test:integration tests/integration/life-area-repository.test.ts`
  and the unit file → PASS. Fix every fixture that builds a `LifeArea` (`grep -rn "weight:" tests`)
  by adding `counts: true`; the account export test sees `counts` on each area (spec §4);
  `pnpm typecheck` → 0 errors.
- [ ] **Step 7: Commit** `feat(areas): a counts switch on areas and one rule for what counts toward the day`

### Task 2: the switch in the area editor, and lighter blocks for what doesn't count

**Files:**
- Modify: `src/components/areas/area-detail.tsx` (switch beside name/colour, saved with `updateAreaAction`
  through the existing `save(..., revert)`), `src/components/calendar/event-block.tsx` (and the Week
  block if separate) for reduced opacity when `!countsTowardDay(item, off)`
- Test: `tests/component/area-detail*.test.tsx` (existing file for the Area page),
  `tests/component/` the event-block test

**Interfaces:** Consumes Task 1. Views get `off` from the `areas` they already have.

- [ ] **Step 1: Failing component tests:**
  - Area page shows a switch named **Count toward my day**, on by default, with the hint text from
    Global Constraints; clicking calls `updateAreaAction({ id, counts: false })`; a failed save turns it
    back on and shows "Couldn't save".
  - An event whose only area is off renders with `data-counts="false"` (style it with `opacity-60`);
    a free event and a counting event render without it.
- [ ] **Step 2: Run** the two files with `--project component` → FAIL.
- [ ] **Step 3: Implement.** Use the project's existing switch/checkbox pattern (see
  `privacy-panel.tsx`'s AI switch).
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(areas): Count toward my day switch; events that don't count draw lighter`

### Task 3: sleep, one night at a time (domain)

**Files:**
- Create: `src/modules/basics/domain/sleep.ts`
- Modify: `src/modules/basics/domain/routine.ts` (helpers), `src/modules/basics/domain/plan-basics.ts`
  (extract walks, add nights and their wind-down), `src/modules/basics/domain/day.ts`
  (`basicsOfDay` neighbours, `basicsBusy` adds sleep + wind), `src/modules/basics/domain/override.ts`
  (`SleepOverride`), `src/modules/basics/domain/index.ts`
- Test: `tests/unit/domain/sleep.test.ts`; update `tests/unit/domain/plan-basics*.test.ts`

**Interfaces:**
- Produces, in `routine.ts`:
  `sleepTarget(r: Routine): number` = `((r.up - bedMinute(r)) % 1440 + 1440) % 1440` (0 → no sleep);
  `usualNight(r): { bed: number; wake: number }` in minutes after the night date's midnight
  (`bed = bedMinute(r)`, `wake = bed + sleepTarget(r)`).
- Produces, in `override.ts`: `type SleepOverride = { night: LocalDate; bed: number; wake: number }`
  (`bed`, `wake`: 0–1439 wall minutes on a 15-minute step, `bed` < 720 meaning after midnight as in the
  routine; `wake` is the first occurrence after `bed`).
- Produces, in `sleep.ts`:
  `planNight(input: { night: LocalDate; zone: TimeZoneId; items: readonly CalendarItem[]; walks: readonly {start: Instant; end: Instant}[]; routine: Routine; override: SleepOverride | null; now: Instant }): SleepBasic | null`
  where `SleepBasic = { kind: "sleep"; key: \`${night}:sleep\`; night: LocalDate; start: Instant; end: Instant; usual: { bed: number; wake: number }; moved: boolean; short: boolean; pinned: boolean; past: boolean; after: string | null; before: string | null }`.
- `Basic` gains the `SleepBasic` member. `planBasics` input gains
  `nearby: readonly CalendarItem[]` (timed items of the day before and after) and
  `sleepOverrides: readonly SleepOverride[]`; it returns the nights `date − 1` and `date` (whichever
  overlap the date) and the wind-down `[bed − 60, bed)` of each placed night that overlaps the date,
  replacing the routine-fixed wind.
- `basicsOfDay(day, ctx, zone, now, around?: { prev?: CalendarDay; next?: CalendarDay })`;
  `BasicsContext` gains `sleepOverrides: SleepOverride[]`; `basicsBusy(days, …)` passes each day's
  neighbours from `days` and now returns sleep and wind ranges too.

`planNight` algorithm (absolute minutes after the night date's local midnight; `T = sleepTarget`,
`B`/`W` the usual night; 0 targets return null):

```
if override: place [override.bed, override.wake] as pinned; done
if a busy item overlaps [B, W) by ≥ T/2: return null        // a calendar "Sleep" event is the night
mid = B + T/2
E = max end of busy items and walks with start < mid and end > B   (none → −∞)
M = min start of busy items and walks with start ≥ mid and start < W + 720 (none → +∞)
bed  = max(E, B − 120, min(max(B, E), M − T))
wake = min(bed + T, M)
short  = (wake − bed) ≤ T − 60
moved  = |bed − B| ≥ 45 || |wake − W| ≥ 45
after  = title of the item that set E when E > B, else null
before = title of the item that set M when wake == M and wake < bed + T or bed < B, else null
```

Lengths compare wall-clock minutes (DST-proof); `start`/`end` convert with `wallTimeToInstant` on the
night date (minutes ≥ 1440 roll to the next date).

- [ ] **Step 1: Failing tests** in `sleep.test.ts` (zone `America/New_York`, fixed `now`, default
  routine unless said):
  - free calendar → 00:00–08:00, not moved/short/pinned
  - party until 01:00 (busy) → bed 01:00, wake 09:00 (sleeps in), moved, not short, `after: "Party"`
  - party until 02:30 and Class at 08:00 next day → 02:30–08:00, short, `after: "Party"`,
    `before: "Class"`
  - Class at 06:00 → bed 22:00 (2h earlier), wake 06:00, moved, not short, `before: "Class"`
  - Class at 05:00 → bed 22:00 (cap), wake 05:00, short
  - a busy "Sleep" event 23:30–07:30 → null
  - a free event over the night → ignored (normal night)
  - override `{bed: 60, wake: 600}` → 01:00–10:00 pinned, whatever the calendar says
  - night shift (up 15:00, bed 07:00) → night date D places D+1 07:00–15:00
  - bed after midnight (bed 01:00, up 09:00) → night of D is D+1 01:00–09:00
  - `up == bed` → null
  - spring-forward night (2026-03-07 into 03-08 New York) → 8 wall-clock hours, not short; fall-back
    night (2026-10-31 into 11-01) → not moved, not short
  - nights of 2026-12-31 and 2026-01-31 place into the next year/month
  - in `plan-basics` tests: a day returns the morning piece of last night and tonight's night;
    wind-down follows a moved bed; `basicsBusy` includes sleep and wind ranges.
- [ ] **Step 2: Run** `pnpm exec vitest run --project unit tests/unit/domain/sleep.test.ts` → FAIL.
- [ ] **Step 3: Implement** `routine.ts` helpers, `SleepOverride`, `planNight`; extract the walk loop in
  `plan-basics.ts` into `planWalks(date, zone, items, places, walks, now): Walk[]` (same behaviour)
  so the nights can use walks of `date − 1`, `date`, `date + 1`; then wire nights into `planBasics`,
  `basicsOfDay`, `basicsBusy`.
- [ ] **Step 4: Run** the unit project for `tests/unit/domain` → PASS (existing plan-basics and
  notices tests updated only where the wind-down's position legitimately follows the placed bed).
- [ ] **Step 5: Commit** `feat(basics): sleep is planned one night at a time around the calendar`

### Task 4: off hours replace the fixed day window

**Files:**
- Modify: `src/modules/basics/domain/routine.ts` (`offRanges`; delete `slotEndMinute`),
  `src/modules/planning/domain/free-slot.ts`, `src/modules/assistant/domain/{plan-day,fit-new,free-time,answer}.ts`,
  `src/modules/tasks/application/{schedule,add-from-bar}.ts`, `src/modules/insights/application/history.ts`
  and `History.slotEnd` → `History.off` in `summaries.ts`
- Test: `tests/unit/domain/free-slot*.test.ts`, `tests/unit/domain/routine*.test.ts`, the assistant
  domain tests (`assistant-*.test.ts`), `tests/integration/add-from-bar.test.ts`

**Interfaces:**
- Consumes: `bedMinute`, `heavyAfterMinute`, `usualNight` (Task 3).
- Produces: `offRanges(r: Routine): Array<[number, number]>` — wall-minute ranges of any date where
  nothing is suggested: from `F = min(heavyAfterMinute(r), bedMinute(r) − 60)` to the usual wake
  (`F + ((r.up − F) % 1440 + 1440) % 1440`), cut into `[0, 1440)` pieces of that night and the
  previous one.
  `findFreeSlot({ busy, minutes, now, zone, off })` and
  `findSlotOnDay({ busy, minutes, date, fromMinute, now, zone, off })`: the grid runs 00:00–24:00 in
  `SLOT_WINDOW.stepMinutes`, skipping any slot overlapping an `off` range; `SLOT_WINDOW` keeps only
  `stepMinutes` and `days`. `assignSlots` takes `off` instead of `endMinute`.

- [ ] **Step 1: Failing tests:**
  - `offRanges(DEFAULT_ROUTINE)` → `[[0, 480], [1320, 1440]]`
  - bed 01:00, heavyAfter 23:00, up 09:00 → `[[0, 540], [1380, 1440]]`
  - night shift up 15:00, bed 07:00, heavyAfter 05:00 → `[[300, 900]]`
  - `findFreeSlot` with the default routine and nothing busy at 06:00 → 08:00 today (was 09:00)
  - night shift: first slot at 00:00 (or now, rounded) and never in 05:00–15:00
  - day 10 of the search with no basics passed still never offers 03:00 (Review Focus 5)
  - `fitNew` returns no start before wake or after `heavyAfter − minutes`; a tie keeps the earliest
    start at or after the middle of the awake day (spec: no 13:00/17:00)
  - `freeSlots` (via `freeTime`) for a 07:00 riser starts at 07:00
- [ ] **Step 2: Run** the touched unit files → FAIL.
- [ ] **Step 3: Implement** and update every caller listed under Files; `plan-day` drops its
  `startMinute: routine.up` (off hours cover it). `grep -rn "slotEndMinute\|SLOT_WINDOW.startMinute\|AFTERNOON\|EVENING" src` → nothing.
- [ ] **Step 4: Run** `pnpm check` → PASS; `pnpm test:integration tests/integration/add-from-bar.test.ts tests/integration/insights-history.test.ts` → PASS.
- [ ] **Step 5: Commit** `feat(planning): suggestions follow your routine, not a 9-to-10 day`

### Task 5: meal windows follow your meal times

**Files:** Modify `src/modules/basics/domain/routine.ts` (`MEAL_WINDOWS` → `mealWindow`),
`plan-basics.ts`, `routine-suggest.ts`, `notices/domain/notices.ts`. Test: existing plan-basics,
routine-suggest and notices tests.

**Interfaces:** Produces `mealWindow(r: Routine, name: MealName): { from: number; to: number }` =
`[r.meals[name] − 90, r.meals[name] + 150]`, clipped to the usual awake span
`[r.up, bedMinute(r) − 60]` (spec: a window never reaches into sleep).

- [ ] **Step 1: Failing tests:** default lunch 12:30 → 11:00–15:00; breakfast 06:00 with up 05:30 →
  05:30–08:30 (clipped at wake); a meal near bed never reaches wind-down; `routine-suggest` buckets a
  10:45 meal as breakfast for someone whose breakfast is 09:30.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement**, replacing every `MEAL_WINDOWS[...]`.
- [ ] **Step 4: Run** the unit domain tests → PASS.
- [ ] **Step 5: Commit** `feat(basics): meal windows follow your own meal times`

### Task 6: sleep changes are saved (migration, repository, use cases, actions, export)

**Files:**
- Create: `supabase/migrations/20261218000001_sleep_overrides.sql`
- Modify: `src/modules/basics/application/ports.ts` (`BasicsRepository.sleep`),
  `src/modules/basics/application/basics.ts` (use cases; `getBasicsContext` loads sleep overrides from
  `range.from − 1`), `src/infrastructure/db/basics-repository.ts`, `src/app/(app)/basics-action.ts`,
  `src/modules/profile/application/account-use-cases.ts` (export), `database.types.ts`
- Test: `tests/integration/basics-repositories.test.ts`, `tests/integration/autopilot-rls.test.ts`,
  `tests/unit/application/` basics use-case test, `tests/integration/account.test.ts` (export)

**Interfaces:**
- Table: `sleep_overrides (owner_id uuid references auth.users on delete cascade, night date, bed_minute int check (bed_minute between 0 and 1439 and bed_minute % 15 = 0), wake_minute int (same check), primary key (owner_id, night))`,
  RLS like `basic_overrides` (select/insert/update/delete `to authenticated` with `owner_id = auth.uid()`, `with check` on update).
- Port: `sleep: { list(userId, range: {from; to}): Promise<SleepOverride[]>; set(userId, o: SleepOverride): Promise<void>; clear(userId, night: LocalDate): Promise<void>; listAll(userId): Promise<SleepOverride[]> }`.
- Use cases: `moveSleep(actor, input: { night, bed, wake }, deps): Promise<{ undo: SleepUndo }>`,
  `resetSleep(actor, { night }, deps)`, `undoSleep(actor, { night, previous: SleepOverride | null }, deps)`;
  `SleepUndo = { night: LocalDate; previous: SleepOverride | null }`. Zod-validated like the meal ones
  (15-minute step, 0–1439, `bed != wake`).
- Actions in `basics-action.ts`: `moveSleepAction`, `resetSleepAction`, `undoSleepAction`, revalidating
  like the meal actions.

- [ ] **Step 1: Failing tests:** repository set/list/clear/listAll round-trip; another user can't read
  or write (RLS); `moveSleep` with `bed: 61` → `validation_failed`; `moveSleep` then `undoSleep`
  restores no row; export JSON contains `sleepOverrides`; deleting the account removes the rows.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement**; apply with `pnpm exec supabase migration up`, then `pnpm db:types`.
- [ ] **Step 4: Run** `pnpm test:integration tests/integration/basics-repositories.test.ts tests/integration/autopilot-rls.test.ts tests/integration/account.test.ts` and the unit file → PASS.
- [ ] **Step 5: Commit** `feat(basics): a night's sleep can be changed and is saved`

### Task 7: the sleep block and its card

**Files:**
- Modify: `src/components/calendar/basic-blocks.tsx` (render `kind: "sleep"`, clipped to the day),
  `src/components/editor/editor-provider.tsx` and `src/components/editor/pending.ts`
  (`editor.sleep(...)`, `sleepSaves`, `withSleepSaves`, mirroring `editor.meal` / `mealSaves` /
  `withMealSaves` with Undo), `src/components/calendar/use-basics.ts` (neighbours + `sleepSaves`),
  `src/components/calendar/today-view.tsx` / `week-view.tsx` (pass prev/next days),
  `src/app/(app)/week/page.tsx` (load one day either side for basics and calendar: `from − 1`, `to + 1`,
  rendering still 7 days), `src/app/(app)/layout.tsx` (wire the new actions where the meal ones are)
- Create: `src/components/calendar/sleep-card.tsx`
- Test: `tests/component/sleep-card.test.tsx`, the Today view component test, `tests/unit/editor-pending.test.ts`

**Interfaces:** Consumes `SleepBasic` (Task 3) and the actions (Task 6). Produces
`editor.sleep(change: { action: "move"; bed: number; wake: number } | { action: "reset" }, input: { night: LocalDate }, text: string): void`.

- [ ] **Step 1: Failing tests:**
  - Today shows a block labelled "Sleep" from 00:00 to 08:00 and from 00:00 tonight; with a party
    until 01:00 the label reads "Sleep · after Party"; a short night reads "Sleep · about 5h 30m"
    (`formatDuration` rounded to 30 minutes).
  - The block is quieter than events: muted fill, no border; it's a button named "Sleep, 00:00 to 08:00".
  - Clicking opens a card with "Bed" and "Wake" time selects (15-minute steps) and, only when pinned,
    **Back to Orbit's time**; changing Bed to 23:00 calls `moveSleepAction({ night, bed: 1380, wake: 480 })`,
    the block moves at once, and Undo restores it; a failed save puts it back and shows "Couldn't save".
  - `withSleepSaves` applies pending saves over server overrides and drops failed ones (mirror the
    `withMealSaves` tests).
- [ ] **Step 2: Run** with `--project component` / `--project unit` → FAIL.
- [ ] **Step 3: Implement**, following `MealCard` and the meal path in `editor-provider.tsx`.
- [ ] **Step 4: Run** → PASS; `pnpm typecheck` → 0.
- [ ] **Step 5: Commit** `feat(today): sleep shows as a quiet block with a card to change the night`

### Task 8: timeline start and heavy days from your routine; counted planned time

**Files:** Modify `src/modules/events/domain/layout.ts` (`timelineStart`, `dayStats`; delete
`DEFAULT_START_MINUTE`, `HEAVY_MINUTES`), `today-view.tsx`, `week-view.tsx`.
Test: `tests/unit/domain/layout*.test.ts`, Today/Week component tests.

**Interfaces:**
- `timelineStart(days, zone, wake: number)`: the hour (floor) of the earliest of `wake` and each
  day's first timed start; views pass the minute the day's sleep basic ends on that date
  (0 when the morning is awake, e.g. night shift; `routine.up` when no basics).
- `dayStats(day, zone, start, ctx: { off: ReadonlySet<LifeAreaId>; awakeMinutes: number })`: planned
  minutes count only items where `countsTowardDay`; `heavy = planned ≥ 0.6 × awakeMinutes`;
  `awakeMinutes = 1440 − sleepTarget(routine)`; `OPEN_MINUTES` stays 120.

- [ ] **Step 1: Failing tests:** default routine, empty day → start 08:00; up 06:30 → 06:00; night shift
  → 00:00; an event at 05:00 → 05:00; a recurring Sleep event in an off area adds 0 planned minutes;
  9h 36m counted is heavy for the default 16h awake day, 9h 30m isn't; a 12h awake day is heavy at
  7h 12m.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(today): the timeline starts when you wake; heavy means 60% of your awake day`

### Task 9: Me, the heatmap and the recap count only what counts

**Files:** Modify `src/modules/insights/domain/time.ts` (`Span.busy`), `summaries.ts` (`meSummary`),
`patterns.ts` (input spans filtered for load), `src/components/me/week-bars.tsx` (the quiet line),
`src/modules/assistant/domain/week-recap.ts`. Test: `tests/unit/domain/insights-*.test.ts` (the
summaries/me tests), `tests/component/me-*.test.tsx`.

**Interfaces:**
- `Span` gains `busy: boolean` (from the item); `spansOf` still returns every timed event (spec §5:
  habits, people, Slipping, Area pages keep seeing all of them).
- `meSummary` filters `h.past` with `countsTowardDay(span, offAreas(h.areas))` for `bars`, `trends`,
  `heat`, `lead` and the patterns' load input, and returns `notCounted: Array<{ name: string; minutes: number }>`
  (off areas with minutes this week, sort order).

- [ ] **Step 1: Failing tests:** an off area "Sleep" with 56h this week is absent from `bars`, `trends`,
  `heat` and the lead, and `notCounted` is `[{ name: "Sleep", minutes: 3360 }]`; a free event is in no
  bar; a habit whose event is free still counts as kept; Me renders `Not counted: Sleep 56h` under the
  bars, muted; two off areas → `Not counted: Sleep 56h, Commute 5h`; none → no line.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(me): areas that don't count leave the totals and show as one quiet line`

### Task 10: this week so far against a usual week so far

**Files:** Modify `src/modules/insights/domain/time.ts` (`weeklyMinutesSoFar`), `summaries.ts`
(`averageOf` callers in `meSummary` and `areaDetail`), `week-recap.ts`. Test: summaries tests,
`tests/unit/domain/assistant-*recap*.test.ts`.

**Interfaces:** `weeklyMinutesSoFar(spans, weeks, now, zone, share)`: each past week capped at the
same weekday and wall time as `now` in its own week (`wallTimeToInstant(addDays(week.start, k), minuteOfDay(now))`);
`average` in `meSummary` and `areaDetail` becomes the mean of those six capped weeks (the Area page
has the same bug; fixing it with the same rule is a plan-level call, flagged to the developer).

- [ ] **Step 1: Failing tests:** on Wednesday 12:00, a usual week with 10h every Monday and 10h every
  Friday has `average` 10h (not 20h); the recap line reads "10h so far this week, against 10h by now
  in a usual week" when this week matches; a week across fall-back caps at the same wall time.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement**; recap copy: `against ${hours(usual)} by now in a usual week`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `fix(me): compare this week so far with a usual week so far`

### Task 11: sleep notices and the short-nights pattern

**Files:** Modify `src/modules/notices/domain/notices.ts`, `src/modules/insights/domain/patterns.ts`
(`late()`), `src/modules/insights/application/history.ts` (load sleep overrides for the window so past
nights place as they were). Test: notices tests, patterns tests.

**Interfaces:** Consumes `SleepBasic` from `input.basics`. Notice ids: `sleep-short:${night}`,
`sleep-early:${night}` (dismissable per day as today).

- [ ] **Step 1: Failing tests:**
  - On Thursday (and on Wednesday evening after 18:00 for Thursday's night), a short Thursday night
    shows "Thursday night: about 5h 30m of sleep. Party ends at 2:30 and Class starts at 8:00."
    (clock format from `input.clock`; names from `after`/`before`; a missing one drops its clause).
  - A night moved 45+ minutes earlier shows "Early start Friday: aim for bed at 22:00." on Thursday.
  - Pinned nights get neither notice. Dismissed ids are not shown.
  - `late()` → "4 nights in the last 4 weeks were planned under 6h of sleep." with 4 short past nights
    under 6h; target 6h → the line uses 4h; fewer than 2 such nights → null; a recurring Sleep event
    in an off area no longer produces any "late" pattern.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(notices): short nights and early starts; the late pattern counts short nights`

### Task 12: drag a night

**Files:** Modify `src/components/calendar/basic-blocks.tsx` (sleep joins the meal drag),
the meal-drag hook it uses. Test: the component test that covers meal drag.

- [ ] **Step 1: Failing test:** dragging the evening piece of tonight's sleep 30 minutes up calls
  `moveSleepAction` with bed and wake both 30 minutes earlier (length kept, 15-minute snap); the
  morning piece drags the same night.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(today): drag a night's sleep`

### Task 13: end-to-end, docs, final check

**Files:** Create `tests/e2e/your-day.spec.ts`; modify `docs/ARCHITECTURE.md` only if a module boundary
changed (it shouldn't); add the stage to the spec's status line.

- [ ] **Step 1: E2E** (follow the existing e2e helpers for a signed-in seeded user):
  - an area switched off: its event draws lighter, Today's planned time excludes it, Me shows
    `Not counted:`;
  - a party until 02:30 before an 08:00 class: Today shows the short-night notice and the sleep block
    after Party; moving Bed in the card sticks after reload; Back to Orbit's time restores it;
  - with the routine up 15:00 / bed 07:00, "Find a time" for an Inbox task lands outside 07:00–15:00.
- [ ] **Step 2: Run** `pnpm test:e2e tests/e2e/your-day.spec.ts` → PASS, then the full `pnpm test:e2e`
  on a quiet machine (`uptime` load below the core count) → PASS.
- [ ] **Step 3:** `grep -rnE "\b(540|1320|480)\b|13 \* 60|17 \* 60" src/modules --include=*.ts | grep -v DEFAULT_ROUTINE`
  → nothing that is a day window. `pnpm check` and `pnpm test:integration` → PASS.
- [ ] **Step 4: Commit** `test(e2e): your day, sleep, and areas that don't count`
