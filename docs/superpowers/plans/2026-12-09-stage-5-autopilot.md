# Stage 5: Autopilot and notices — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Orbit places meals, walks with leave times, and a wind-down band on the calendar by itself, moves them as plans change, lets the student skip or move a meal, and shows From Orbit notices with one-tap fixes — with no setup and no API key.

**Architecture:** A new `basics` module holds the routine, places and a pure `planBasics` that runs on the server (first render, scheduling's busy set) and again in the browser over the editor's pending days, so basics glide on every drag. Places are grouped from event location text; walking minutes come from the student, then an optional OpenRouteService adapter (only with a key and Home set), then a 15-minute estimate. A new `notices` module holds pure rule generators that the Today side column runs over the live basics; fixes go through the editor's existing save queue with Undo.

**Tech Stack:** Next.js 16 App Router (`after()` for background lookups), React 19, Supabase Postgres + RLS, Zod, Vitest (unit, component/jsdom, integration), Playwright.

**Spec:** `docs/superpowers/specs/2026-12-09-stage-5-autopilot-design.md` (binding; §4 is the contract). Parent: `docs/superpowers/specs/2026-12-04-orbit-v1-design.md`. Visual spec: `docs/design/prototype.html` (`planBasics`, `notices()`, `.lv`, `.sugg`, `.wb.auto`, Settings `SET.routine`/`SET.places`, around lines 380–900 and 1340–1375).

## Global Constraints

- Project rules win: `CLAUDE.md`, `.claude/rules/architecture.md` (domain pure, no `Date.now()`; components never import infrastructure; Zod at boundaries; adapters wired only in `data.ts`/`*-action.ts`/`route.ts`), `.claude/rules/privacy-security.md` (never log titles, notes or location text; IDs and error codes only; RLS + app-layer ownership; secrets server-only), `.claude/rules/time.md` (IANA zones, half-open ranges, DST tests, fixed clock, profile zone ≠ machine zone).
- Never run `pnpm db:reset`. Apply migrations with `pnpm exec supabase migration up`, then `pnpm db:types`.
- No AI attribution in commit messages (no Co-Authored-By, no "Generated with").
- No rule names an activity or a personal goal. Copy is neutral, built from times, places and titles on the calendar.
- Routine defaults: Breakfast 08:30 (510), Lunch 12:30 (750), Dinner 18:30 (1110), Up at 08:00 (480), In bed by 00:00 (1440), No heavy work after 22:00 (1320), Protect meals on. No row = defaults.
- Meals: 30 minutes, on a 15-minute grid, nearest the usual time. Windows: breakfast 420–630 (start clamped to Up at), lunch 690–900, dinner 1020–1260. `moved` when ≥45 minutes from usual. Late dinner: first free 30 minutes after 1260 that ends by wind-down's start.
- Wind-down: In bed by − 60 → In bed by, clipped to the day (bed 00:30 → 1410–1440).
- Walks: estimate 15 minutes when no row exists. Online = location empty, a URL, or one of "zoom", "meet", "teams", "online" (whole-word, case-insensitive); a meeting link alone is not online. Location "tbd"/"tba"/"-"/"—" = no place.
- Busy items for basics and scheduling: timed, non-cancelled, `busy: true`; all-day and free events ignored.
- Fixes change only Orbit-created events (`origin === null`) and task blocks, one occurrence; never at a time before `now`.
- Map service: OpenRouteService, only when `OPENROUTESERVICE_API_KEY` is set **and** Home is set; results > 25 km from Home rejected; pairs in use = consecutive placed items (and Home) from 7 days ago to 14 days ahead. Rendering never waits on lookups.
- Copy, verbatim:
  - Meal labels: "Breakfast", "Lunch", "Dinner"; "Moved from <time>"; "Late dinner, after <title>"
  - Leave notes: "Leave <time>, <n> min walk"; estimate "Leave <time>, about <n> min"; tight "Leave <time>, you'd be late"; Now strip "Leave at <time>"
  - Meal card: "Ate it", "Skipped", "Back to Orbit's time"
  - Meal toasts (with Undo): "<Meal> skipped", "<Meal> eaten", "<Meal> moved to <time>", "<Meal> back to Orbit's time"
  - Notices: "There's no time for <meal> today"; "End <title> at <time>, eat at <time>"; "Add a snack at <time>"; "<Meal> moved to <time>"; "You skipped <meal>"; "You'd be late to <title>" with body "The walk to <place> takes <n> minutes, and <title> starts at <time>."; "<title> runs past <time>"; "End it at <time>"; buttons "Not now" / "Got it"; pager "<i> of <n>" with buttons labelled "Previous message" / "Next message"
  - Settings → Routine lede: "Orbit plans meals, walks and sleep around your calendar from these. Change anything and the rest of the week re-plans." Hints: Protect meals "Orbit tells you when a plan would push a meal out."; In bed by "Orbit keeps the hour before free to wind down."; Up at "Orbit won't plan breakfast earlier."; No heavy work after "Orbit won't plan studying or calls later than this."
  - Settings → Places lede: "Orbit adds the walk before anything that's somewhere else and tells you when to leave. Fix any time that's off." Minute sources: "estimate", "from maps", "yours". Attribution when any minutes are "from maps": "Walking times © openrouteservice.org, map data © OpenStreetMap contributors".
- Times via `formatClock(at, zone, timeFormat)` as elsewhere; meal names lowercase inside sentences ("You skipped lunch").

## Review Focus

1. **Profile zone ≠ browser zone, on a DST day** (browser Tokyo, profile New York, 2026-03-08 and 2026-11-01): lunch sits at 12:30 New York wall-clock, not shifted. Pinned in Tasks 6 and 13.
2. **A meal pinned by a drag on a day that then fills up**: it stays where the student put it, and the other meals re-plan around it. Pinned in Task 6.
3. **A pending drag that fails to save**: live basics return to where the server's day puts them; no meal stays at the optimistic spot. Pinned in Task 8.
4. **An event that crosses midnight** (23:00–01:00): on each day, meals and walks use only its part of that day; the walk home is on the day it ends. Pinned in Task 6.
5. **Junk location text** ("TBD", "—", "https://zoom.us/j/1", "Room 310" alone): no bogus place, no walk; "Room 310" alone yields no place key. Pinned in Task 3.

---

### Task 1: Tables for routine, places, overrides, dismissals and the suggestion log

**Files:**
- Create: `supabase/migrations/20261212000000_autopilot.sql`
- Modify: `src/infrastructure/db/database.types.ts` (regenerated)
- Test: `tests/integration/autopilot-rls.test.ts`

**Interfaces:**
- Produces tables (all `owner_id uuid not null references auth.users (id) on delete cascade`, RLS `TO authenticated` with `(select auth.uid()) = owner_id` on select/insert/update/delete, `WITH CHECK` on insert and update, as `20261204000000_profiles_and_life_areas.sql`):
  - `routine_settings (owner_id primary key, settings jsonb not null, updated_at timestamptz not null default now())`
  - `places (id uuid pk default gen_random_uuid(), owner_id, name text 1–200, key text 1–200, is_home bool not null default false, address text null ≤ 500, lat double precision null, lng double precision null, source text check in ('seen','you'), created_at, updated_at, unique (owner_id, key), unique (owner_id, id))` plus a partial unique index on `(owner_id) where is_home`
  - `place_walks (owner_id, place_a uuid, place_b uuid, minutes int check 1–180, source text check in ('maps','you'), updated_at, primary key (owner_id, place_a, place_b), check (place_a < place_b), foreign keys (owner_id, place_a) and (owner_id, place_b) → places (owner_id, id) on delete cascade)`
  - `basic_overrides (owner_id, date date, meal text check in ('breakfast','lunch','dinner'), skipped bool not null default false, moved_minute int null check 0–1439, check (skipped or moved_minute is not null), primary key (owner_id, date, meal))`
  - `notice_dismissals (owner_id, notice_id text 1–200, date date, created_at, primary key (owner_id, notice_id, date))`
  - `suggestion_log (id uuid pk, owner_id, kind text check in ('meal_fix','snack','end_late'), life_area_id uuid null references life_areas on delete set null, weekday smallint 0–6, hour smallint 0–23, outcome text check in ('accepted','dismissed','ignored'), date date, created_at)`; no update or delete policy for `authenticated` on this table (insert + select only).

- [ ] **Step 1: Failing integration test** `tests/integration/autopilot-rls.test.ts` using the two-user helpers in `tests/integration/helpers.ts`: for each table, user A inserts a row; user B's select returns none, B's update/delete affect 0 rows, B inserting with A's `owner_id` fails; a `place_walks` row referencing another user's place fails; a second `is_home` place for A fails; deleting user A removes A's rows from every table (as `account.test.ts` checks deletion).
- [ ] **Step 2: Run** `pnpm test:integration tests/integration/autopilot-rls.test.ts`. Expected: FAIL (relation does not exist).
- [ ] **Step 3: Write the migration** (header comment with rollback, as `20261211000000_tasks_inbox.sql`), then `pnpm exec supabase migration up` and `pnpm db:types`.
- [ ] **Step 4: Run** the test file, then `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(db): tables for routine, places, meal changes, notice dismissals and the suggestion log`.

### Task 2: The routine and Settings → Routine

**Files:**
- Create: `src/modules/basics/domain/routine.ts`, `src/modules/basics/domain/index.ts`, `src/modules/basics/application/ports.ts`, `src/modules/basics/application/routine.ts`, `src/modules/basics/application/index.ts`, `src/infrastructure/db/basics-repository.ts`, `src/components/settings/routine-form.tsx`, `src/app/(app)/settings/routine-action.ts`
- Modify: `src/components/settings/settings-nav.tsx` (add "Routine" and "Places" first, prototype order: Routine, Places, Account, Connections, Data and privacy), `src/app/(app)/settings/[section]/page.tsx`, `src/app/(app)/data.ts` (deps + `loadRoutine`)
- Test: `tests/unit/domain/routine.test.ts`, `tests/integration/basics-repositories.test.ts`, `tests/component/routine-form.test.tsx`

**Interfaces:**
- Produces:
  - `RoutineSchema` (Zod, strict) and `type Routine = { meals: { breakfast: number; lunch: number; dinner: number }; up: number; bed: number; heavyAfter: number; protectMeals: boolean }` (minutes of the day; `bed` 0–1440 where values < 720 mean after midnight and are normalized to +1440 by `bedMinute`; others 0–1439 on a 15-minute step).
  - `DEFAULT_ROUTINE: Routine` (Global Constraints values), `bedMinute(r: Routine): number`, `MEAL_WINDOWS: Record<MealName, { from: number; to: number }>`, `type MealName = "breakfast" | "lunch" | "dinner"`.
  - Port `BasicsRepository` in `ports.ts` with `routine.get(userId): Promise<Routine | null>`, `routine.save(userId, r)`; later tasks add `overrides`, `dismissals`, `log` to the same port.
  - `getRoutine(actor, deps): Promise<Routine>` (defaults when no row), `saveRoutine(actor, input: unknown, deps)` (Zod-parsed).
  - `saveRoutineAction(input: unknown): Promise<ActionResult<Routine>>` in `routine-action.ts`, revalidating the app layout.

- [ ] **Step 1: Failing tests:** `routine.test.ts`: `RoutineSchema.parse(DEFAULT_ROUTINE)` round-trips; a minute not on a 15-minute step is refused; `bedMinute({...DEFAULT_ROUTINE, bed: 30})` is 1470 and `bed: 1380` is 1380. Integration: no row → `getRoutine` returns `DEFAULT_ROUTINE`; save then get returns the saved value; another user's save never shows. Component: `/settings/routine` renders the lede and rows verbatim (Breakfast, Lunch, Dinner, Protect meals, In bed by, Up at, No heavy work after, with the hints), time inputs with `step="900"`; changing Lunch to 13:00 calls `saveRoutineAction` with `meals.lunch: 780`.
- [ ] **Step 2: Run** the three files. Expected: FAIL.
- [ ] **Step 3: Implement.** Form saves on change (as the account form does), groups "Meals" and "Sleep and energy" as the prototype's `SET.routine`.
- [ ] **Step 4: Run** the files and `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(settings): a Routine page with defaults that need no setup`.

### Task 3: Place keys and online locations

**Files:**
- Create: `src/modules/basics/domain/place.ts`
- Modify: `src/modules/basics/domain/index.ts`
- Test: `tests/unit/domain/place.test.ts`

**Interfaces:**
- Produces:
  - `placeKey(location: string | null): string | null` — lowercase; drop text after the first comma; remove room words and numbers (`room N`, `rm N`, `#N`, a standalone number, `N[a-z]?` like "310b"); collapse punctuation and spaces; null for empty, online, or no-place text.
  - `isOnlineLocation(location: string | null): boolean`.
  - `type Place = { id: PlaceId; name: string; key: string; isHome: boolean; address: string | null; lat: number | null; lng: number | null; source: "seen" | "you" }` and `PlaceIdSchema` (branded uuid, in shared domain beside the other ids).
  - `placeOf(item: Pick<CalendarItem, "location">, places: readonly Place[]): Place | null` (by key).

- [ ] **Step 1: Failing table test** `place.test.ts`:
  - "Richards Hall 310" → "richards hall"; "Richards Hall, Room 210" → "richards hall"; "Snell Library 2F" → "snell library" (a `\d+[a-z]?` token is room-like); "Dojang" → "dojang"; "  Studio  B. " → "studio b".
  - Review Focus 5: "TBD", "tba", "-", "—", "" → null; "https://zoom.us/j/1" → null; "Zoom" and "online" → null; "Room 310" → null; "#4" → null.
  - `isOnlineLocation("Microsoft Teams")` true; `isOnlineLocation("Meeting room 2")` false ("meet" is whole-word only).
  - `placeOf({ location: "Richards Hall 210" }, [richards])` returns the place keyed "richards hall".
- [ ] **Step 2: Run** `pnpm vitest run tests/unit/domain/place.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** with plain regexes; no I/O.
- [ ] **Step 4: Run** it and `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(basics): group event locations into places`.

### Task 4: Places data: seen places, Home, walking minutes and pairs in use

**Files:**
- Create: `src/infrastructure/db/place-repository.ts`, `src/modules/basics/application/places.ts`, `src/modules/basics/domain/walk.ts`
- Modify: `src/modules/basics/application/ports.ts`, `src/app/(app)/data.ts` (deps; `loadCalendar` calls `notePlaces` for the loaded days)
- Test: `tests/unit/domain/walk.test.ts`, `tests/integration/places.test.ts`

**Interfaces:**
- Consumes: `placeKey`, `Place` (Task 3); `CalendarDay` (events domain).
- Produces:
  - `type PlaceWalk = { a: PlaceId; b: PlaceId; minutes: number; source: "maps" | "you" }` (a < b).
  - `walkBetween(a: PlaceId, b: PlaceId, walks: readonly PlaceWalk[]): { minutes: number; source: "maps" | "you" | "estimate" }` — "you" beats "maps" beats the 15-minute estimate. `ESTIMATED_WALK_MINUTES = 15`.
  - `pairsInUse(days: readonly CalendarDay[], places: readonly Place[]): Array<[PlaceId, PlaceId]>` — consecutive placed busy items per day (and Home before the first / after the last when Home is set), deduplicated, ordered pairs.
  - Port `PlaceRepository`: `list(userId)`, `upsertSeen(userId, rows: { key; name }[])` (insert missing keys only; never overwrite a name), `rename(userId, id, name)`, `setHome(userId, input: { name: string; address: string | null })` (creates or updates the one home place, key from `placeKey(name) ?? "home"`), `walks(userId)`, `setWalk(userId, a, b, minutes, source)`, `setCoordinates(userId, id, lat, lng)`.
  - `notePlaces(userId, days, deps): Promise<void>` — upserts a `seen` place for every distinct key among the days' busy timed items, display name = the first location text seen for that key (trimmed, address tail after the comma dropped).
  - `getPlaces(actor, deps): Promise<{ places: Place[]; walks: PlaceWalk[] }>`.

- [ ] **Step 1: Failing tests:** `walk.test.ts`: `walkBetween` returns `{minutes: 15, source: "estimate"}` with no rows, the "you" row over a "maps" row, and is order-insensitive; `pairsInUse` for Home → Library → Richards → (online) → Library gives Home–Library, Library–Richards, Richards–Library (deduplicated with the first), Library–Home. Integration: `notePlaces` twice is idempotent; a later different spelling of the same key keeps the first name; `setHome` twice keeps one home; `setWalk` stores ordered ids whichever order it's given; another user's places never list.
- [ ] **Step 2: Run** both files. Expected: FAIL.
- [ ] **Step 3: Implement.** `notePlaces` runs after the calendar read in `loadCalendar` (awaited, cheap, idempotent).
- [ ] **Step 4: Run** and `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(basics): places Orbit has seen, Home, and walking minutes`.

### Task 5: Settings → Places

**Files:**
- Create: `src/components/settings/places-panel.tsx`, `src/app/(app)/settings/places-action.ts`
- Modify: `src/app/(app)/settings/[section]/page.tsx`, `src/modules/basics/application/places.ts` (`renamePlace`, `setHome`, `setWalkMinutes` use cases with ownership checks)
- Test: `tests/component/places-panel.test.tsx`, `tests/integration/places.test.ts` (extend)

**Interfaces:**
- Consumes: Task 4's port and `pairsInUse`, `walkBetween`.
- Produces: actions `renamePlaceAction({ id, name })`, `setHomeAction({ name, address })`, `setWalkMinutesAction({ a, b, minutes })` (minutes 1–180, stored with `source: "you"`), each `ActionResult` and revalidating the layout. The page lists Home first, then places by name; a "Walking times" group lists the pairs in use (from the days −7…+14 around today) plus stored pairs, each "A to B", a minutes input, and its source label.

- [ ] **Step 1: Failing tests:** component: lede verbatim; an estimated pair shows "estimate", a maps pair "from maps", a set pair "yours"; editing minutes to 9 calls `setWalkMinutesAction` with 9; "Set Home" with a name and an address calls `setHomeAction`; the attribution line shows only when some pair is "from maps". Integration: setting minutes on a pair whose place belongs to another user is refused (`not_found`), checked in the use case before the database.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** and `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(settings): a Places page to set Home and fix walking times`.

### Task 6: `planBasics`

**Files:**
- Create: `src/modules/basics/domain/plan-basics.ts`, `src/modules/basics/domain/override.ts`
- Modify: `src/modules/basics/domain/index.ts`
- Test: `tests/unit/domain/plan-basics.test.ts`

**Interfaces:**
- Consumes: `Routine`, `bedMinute`, `MEAL_WINDOWS` (Task 2); `Place`, `placeOf`, `isOnlineLocation` (Task 3); `PlaceWalk`, `walkBetween` (Task 4); `CalendarItem`, `minuteOfDay` (events domain); `wallTimeToInstant` (shared domain).
- Produces:
  - `type BasicOverride = { date: LocalDate; meal: MealName; skipped: boolean; movedMinute: number | null }`.
  - `type Basic =
      | { kind: "meal"; key: string; name: MealName; start: Instant; end: Instant; usual: number; moved: boolean; late: { after: string } | null; skipped: boolean; pinned: boolean; past: boolean }
      | { kind: "meal"; key: string; name: MealName; missing: true }
      | { kind: "walk"; key: string; from: PlaceId; to: PlaceId; start: Instant; end: Instant; minutes: number; estimated: boolean; before: string | null; tight: boolean; past: boolean }
      | { kind: "wind"; key: string; start: Instant; end: Instant }`
    Keys: `"<date>:breakfast"`, `"<date>:walk:<n>"` (n from 0 in order), `"<date>:wind"`. `before` is the item's `key`.
  - `planBasics(input: { date: LocalDate; zone: TimeZoneId; items: readonly CalendarItem[]; routine: Routine; places: readonly Place[]; walks: readonly PlaceWalk[]; overrides: readonly BasicOverride[]; now: Instant }): Basic[]` — spec §4 "Basics" exactly: busy timed non-cancelled items only, clipped to the day; walks first, then meals, then wind-down; `now` sets `past` only.

- [ ] **Step 1: Failing table tests** (`zone` "America/New_York", `now` fixed, items built with a small helper):
  - Empty day → breakfast 08:30, lunch 12:30, dinner 18:30, none moved; wind 23:00–24:00.
  - A class 12:00–13:30 → lunch 13:30, `moved: true` (60 min from usual); a class 12:15–12:45 → lunch 12:45, `moved: false` (15 min).
  - Rehearsal 17:00–21:00 → dinner late at 21:00 with `late: { after: "Rehearsal" }`; rehearsal 17:00–23:30 with bed 00:00 → dinner `missing`.
  - Up at 09:30 → breakfast never before 09:30.
  - Override `skipped` → `skipped: true`, still placed; override `movedMinute: 600` for lunch on a busy 10:00 → lunch at 10:00, `pinned: true` (Review Focus 2: other meals still avoid it).
  - Walks: Home set; Library 09:00–10:00, Richards Hall 10:05–11:00 → walk Home→Library 08:45–09:00 (estimate), walk Library→Richards 09:50–10:05 `tight: true`; walk home after the last item; an online item in between keeps the student at Library; an item with "Room 310" only keeps them where they were.
  - No Home → the day starts at the first placed item (no walk before it), no walk home.
  - A free (`busy: false`) or all-day event is ignored; a cancelled one too.
  - Review Focus 4: an item 23:00–01:00 on day 1 → on day 1 dinner/wind avoid 23:00–24:00; on day 2 the item occupies 00:00–01:00 and the walk home (if placed) starts 01:00.
  - Review Focus 1: on 2026-03-08 and 2026-11-01 (New York DST days) lunch's `start` is the instant of 12:30 New York wall time.
  - `past`: with `now` = 13:00, breakfast and lunch `past: true`, dinner not.
- [ ] **Step 2: Run** `pnpm vitest run tests/unit/domain/plan-basics.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** in wall-clock minutes (as `findSlotOnDay`), converting with `wallTimeToInstant` at the edge; a wall minute in the spring-forward gap is skipped as a candidate.
- [ ] **Step 4: Run** and `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(basics): plan meals, walks and wind-down around the day`.

### Task 7: Basics on the server: context, scheduling, and meal changes

**Files:**
- Create: `src/modules/basics/domain/day.ts` (pure: `BasicsContext`, `basicsOfDay`, `basicsBusy`, so the browser can run them), `src/modules/basics/application/basics.ts` (use cases), `src/app/(app)/basics-action.ts`
- Modify: `src/modules/basics/application/ports.ts` (overrides), `src/infrastructure/db/basics-repository.ts`, `src/app/(app)/data.ts` (`loadBasicsContext(range)`), `src/modules/tasks/application/schedule.ts` (busy set), `src/modules/tasks/application/add-from-bar.ts` (busy set), `src/modules/planning/domain/free-slot.ts` (`endMinute` input)
- Test: `tests/unit/application/basics.test.ts` (or beside the existing application tests), `tests/integration/basics-repositories.test.ts` (extend), `tests/unit/application/add-from-bar.test.ts` and the schedule tests (extend)

**Interfaces:**
- Produces:
  - `type BasicsContext = { routine: Routine; places: Place[]; walks: PlaceWalk[]; overrides: BasicOverride[] }` (overrides for the requested date range).
  - `getBasicsContext(actor, range: { from: LocalDate; to: LocalDate }, deps): Promise<BasicsContext>`.
  - `basicsOfDay(day: CalendarDay, ctx: BasicsContext, zone, now): Basic[]` (calls `planBasics` with the day's timed items and that day's overrides).
  - `basicsBusy(days: readonly CalendarDay[], ctx, zone, now): InstantRange[]` — placed, non-skipped meals and walks.
  - `findFreeSlot` / `findSlotOnDay` accept optional `endMinute` (default `SLOT_WINDOW.endMinute`); `getTaskList` and `planAdd` pass `Math.min(1320, routine.heavyAfter)` and add `basicsBusy` to `busyRanges`.
  - Port `overrides.list(userId, range)`, `overrides.set(userId, o: BasicOverride)`, `overrides.clear(userId, date, meal)`.
  - Use cases + actions (ownership via `requireActor`; inputs Zod-parsed; each returns an `undo` that restores the previous override or its absence): `skipMeal({date, meal})`, `eatMeal({date, meal})` (clears the override), `moveMeal({date, meal, minute})`, `resetMeal({date, meal})`, `undoMeal(undo)`.

- [ ] **Step 1: Failing tests:** `basicsBusy` for a day with lunch skipped excludes lunch and includes the walks; `getTaskList` with a free 12:30–13:00 and the default routine no longer slots a 30-minute task at 12:30; `planAdd` with "read today" and only 12:30 free returns `full`; with `heavyAfter: 1260` nothing is slotted at 21:00; integration: `moveMeal` then `undoMeal` leaves no row; `skipMeal` on an existing moved row and undo restores the moved row; another user can't clear A's override.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** `loadBasicsContext` is a `data.ts` loader for Today and Week; the layout already loads the profile.
- [ ] **Step 4: Run** the files, `pnpm check` and `pnpm test:integration`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(basics): scheduling avoids meals and walks; skip, eat, move and reset a meal`.

### Task 8: Basics on Today, live

**Files:**
- Create: `src/components/calendar/basic-blocks.tsx` (meal blocks, wind band), `src/components/calendar/meal-card.tsx`, `src/components/calendar/use-basics.ts`
- Modify: `src/app/(app)/page.tsx` (load and pass the context), `src/components/calendar/today-view.tsx`, `src/components/calendar/day-timeline.tsx`, `src/components/calendar/event-block.tsx` (leave note), `src/components/calendar/now-strip.tsx`, `src/components/editor/editor-provider.tsx` + `pending.ts` (meal saves ride the save queue with Undo: a `meal` op calling the Task 7 actions), `src/components/editor/editor-provider.tsx` actions prop
- Test: `tests/component/basics-today.test.tsx`

**Interfaces:**
- Consumes: `basicsOfDay`, `BasicsContext` (Task 7, basics domain); `withPending`/`usePendingDays` (editor).
- Produces:
  - `useBasics(day: CalendarDay, ctx: BasicsContext, zone, now): Basic[]` — memoized `basicsOfDay` over the pending day and pending meal overrides.
  - `Editor.meal(op: "skip" | "eat" | "move" | "reset", input: { date: LocalDate; meal: MealName; minute?: number }, text: string): void` — applied to the live context at once, saved through the queue, toast with Undo; on failure the override reverts.
  - Meal blocks carry `data-basic="<key>"` and stable React keys = basic key, so `useFlip` glides them.

- [ ] **Step 1: Failing component tests:** with no events, Today draws "Breakfast", "Lunch", "Dinner" blocks at their minutes; a class over 12:30 → lunch at the next free spot labelled "Moved from 12:30pm" when ≥45 min; a pending drag of the class off 12:30 (editor pending save) puts lunch back at 12:30 before any server answer; Review Focus 3: that pending save failing restores the server day's lunch; a walk shows "Leave 8:45am, about 15 min" on the following block, a tight one "Leave 9:50am, you'd be late"; the Now strip shows "Leave at 9:50am" before that walk; tapping Lunch opens the card with "Ate it", "Skipped"; Skipped calls the editor's `meal("skip", …)` with toast "Lunch skipped"; a pinned meal's card shows "Back to Orbit's time"; dragging Lunch to 13:15 calls `meal("move", { minute: 795 })` with "Lunch moved to 1:15pm"; a basic has no resize handle and no delete; a missing meal draws no block; a late dinner reads "Late dinner, after Rehearsal".
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Meal blocks in the prototype's `.wb.auto` look (area-less, quiet), skipped meals struck through as the prototype's `.skipped`; the wind band faint and not interactive; the timeline's start includes basics' start (breakfast before 08:00).
- [ ] **Step 4: Run** and `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(calendar): meals, leave times and wind-down on Today, moving as you edit`.

### Task 9: Meals on Week

**Files:**
- Modify: `src/app/(app)/week/page.tsx`, `src/components/calendar/week-view.tsx`, `src/components/calendar/week-grid.tsx`
- Test: `tests/component/basics-week.test.tsx`

**Interfaces:**
- Consumes: `useBasics`, the meal block and card (Task 8).

- [ ] **Step 1: Failing tests:** Week draws each day's three meals (no walks, no wind band) in that day's column; a pending drag across days moves the meals on both days; a meal drag within a column calls `meal("move", …)` for that date.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** and `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(calendar): meals on Week`.

### Task 10: Notice rules

**Files:**
- Create: `src/modules/notices/domain/notices.ts`, `src/modules/notices/domain/index.ts`
- Test: `tests/unit/domain/notices.test.ts`

**Interfaces:**
- Consumes: `Basic`, `Routine`, `Place` (basics domain); `CalendarItem`; `LifeArea` (kind). Times are formatted by a `clock` function passed in (the domain can't import the component `formatClock`).
- Produces:
  - `type NoticeFix =
      | { kind: "end_event"; itemKey: string; end: Instant; logKind: "meal_fix" | "end_late" }
      | { kind: "add_snack"; start: Instant; logKind: "snack" | "meal_fix" }`
  - `type Notice = { id: string; title: string; body: string; fix: { label: string; action: NoticeFix } | null; areaId: LifeAreaId | null }` — `id` never contains a title: `"<kind>:<basic key or item key>"`.
  - `noticesFor(input: { date: LocalDate; zone: TimeZoneId; now: Instant; items: readonly CalendarItem[]; basics: readonly Basic[]; routine: Routine; places: readonly Place[]; areas: readonly LifeArea[]; dismissed: readonly string[]; clock: (at: Instant) => string }): Notice[]` — spec §4 notice table, in this order: no-time meals, moved meals, skipped meals, late walks, runs-late; none for a `date` before `now`'s date; dismissed ids removed.
  - Fix eligibility: only items with `origin === null` (task blocks included); one occurrence (`itemKey`); a fix time before `now` → no fix.

- [ ] **Step 1: Failing table tests:** dinner missing behind an Orbit "Prep" 16:30–17:30 and an imported rehearsal 17:30–23:00 (bed 00:00, so no late dinner) → "There's no time for dinner today" with fix "End Prep at 5pm, eat at 5pm" (ending Prep 30 min earlier opens 17:00–17:30); the same with Prep imported (origin set) → fix "Add a snack at 4:15pm" (with `now` 10:00: the latest free 15 minutes before the 90+ min rehearsal is 16:15–16:30, just before Prep); with every minute from now to the rehearsal busy → no fix; Protect meals off → no meal notices; lunch moved → "Lunch moved to 1:30pm" with body naming the class and no fix; skipped lunch with a 2-hour exam at 15:00 → "You skipped lunch", "Add a snack at 2:45pm"; a tight walk → "You'd be late to Lab" with the body verbatim; an Orbit study block 21:00–23:00 in an academics area with heavyAfter 22:00 → "Study runs past 10pm", "End it at 10pm"; a synced one → no fix; a fix time before `now` → no fix; a dismissed id → gone; a past date → []; no notice `id` contains a title.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** as pure functions; copy from Global Constraints.
- [ ] **Step 4: Run** and `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(notices): rules for missing and moved meals, late walks and late work`.

### Task 11: From Orbit on Today

**Files:**
- Create: `src/components/calendar/from-orbit.tsx`, `src/modules/basics/application/notices.ts` (dismiss + log use cases), `src/app/(app)/notice-action.ts`
- Modify: `src/modules/basics/application/ports.ts`, `src/infrastructure/db/basics-repository.ts` (dismissals, log), `src/components/calendar/today-view.tsx` (side column, above Not scheduled yet), `src/app/(app)/page.tsx` (dismissed ids for the day), `src/components/editor/editor-provider.tsx` (an `addEvent(input, text)` that creates a one-off Orbit event drawn at once with Undo, if no existing path does)
- Test: `tests/component/from-orbit.test.tsx`, `tests/integration/basics-repositories.test.ts` (extend)

**Interfaces:**
- Consumes: `noticesFor` (Task 10) over `useBasics` output; `Editor.reschedule` for `end_event`; `Editor.addEvent` for `add_snack` (title "Snack", 15 minutes, no area, no location).
- Produces: `dismissNoticeAction({ id, date })`, `logSuggestionAction({ kind, areaId, at, outcome })` (weekday/hour/date computed in the profile zone on the server; never a title). A fix tap: runs the fix, logs `accepted`; "Not now": dismisses, logs `dismissed`; "Got it": dismisses only.

- [ ] **Step 1: Failing tests:** with two notices the pager reads "1 of 2", "Next message" shows the second; the fix button for an `end_event` calls `editor.reschedule` with the new end and toasts with Undo; `add_snack` adds a "Snack" event at the fix time; "Not now" calls `dismissNoticeAction` and the notice disappears at once; "Got it" shows for a notice with no fix; integration: a dismissal hides only that day's notice; `suggestion_log` rows carry no title column and the right weekday/hour in the profile zone; a log for another user's area id is refused.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** in the prototype's `.sugg` look; notices show with Ask Orbit off.
- [ ] **Step 4: Run** and `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(today): From Orbit notices with one-tap fixes`.

### Task 12: Walking times from OpenRouteService (only with a key)

**Files:**
- Create: `src/modules/basics/application/lookups.ts`, `src/infrastructure/maps/openrouteservice-client.ts`, `tests/fixtures/openrouteservice/` (recorded geocode and matrix responses, no personal data)
- Modify: `src/modules/basics/application/ports.ts` (`MapService`), `src/infrastructure/config/env-schema.ts` (`OPENROUTESERVICE_API_KEY` optional, server-only), `.env.example`, `src/app/(app)/data.ts` (wire the adapter or a null one; schedule `runLookups` with `after()` from `loadCalendar`), `src/components/settings/privacy-panel.tsx` (one line on what's sent when the key is on)
- Test: `tests/unit/application/lookups.test.ts`, `tests/integration/openrouteservice-client.test.ts` (fixtures via a fake fetch)

**Interfaces:**
- Produces:
  - Port `MapService = { geocode(text: string, near: { lat: number; lng: number } | null): Promise<{ lat: number; lng: number } | null>; walkingMinutes(pairs: Array<{ from: LatLng; to: LatLng }>): Promise<Array<number | null>> }`; `nullMapService` (always null).
  - `runLookups(userId, days, deps & { maps: MapService }): Promise<void>` — no-op without Home; geocodes Home's `address ?? name` first, then each place without coordinates, focused on Home, rejecting results > 25 km from Home (haversine); fetches minutes (rounded up, 1–180) for `pairsInUse` lacking a row where both places have coordinates; stores `source: "maps"`; never overwrites a "you" row. Errors logged as `{ code }` only.
  - The adapter: geocode `GET https://api.openrouteservice.org/geocode/search?text=…&focus.point.lat=…&focus.point.lon=…&size=1`; matrix `POST https://api.openrouteservice.org/v2/matrix/foot-walking` with `metrics: ["duration"]`; key in the `Authorization` header; Zod-parsed responses; 5 s timeout.

- [ ] **Step 1: Failing tests:** `runLookups` with no Home calls nothing; with Home, geocodes Home first and passes it as `near`; a result 40 km away is not stored; a pair with a "you" row is not fetched; a failing service stores nothing and logs only a code (assert the logger got no location text). Adapter: fixtures parse to coordinates and minutes; a non-200 returns null; the key is never in a thrown message.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Without the env var, `data.ts` wires `nullMapService` and skips `after()`.
- [ ] **Step 4: Run** and `pnpm check` and `pnpm test:integration`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(basics): real walking times from OpenRouteService when a key is set`.

### Task 13: Export, end-to-end and docs

**Files:**
- Modify: `src/modules/profile/application/account-use-cases.ts` (export routine, places, walks, overrides, dismissals, suggestion log), `tests/integration/account.test.ts`, `docs/TESTING.md`, `docs/superpowers/specs/2026-12-04-orbit-v1-design.md` (§7 amendments from the Stage 5 spec)
- Create: `tests/e2e/autopilot.spec.ts`

- [ ] **Step 1: Failing tests:** integration: the export holds the six new collections for the user only. E2E (desktop and mobile; `timezoneId: "Asia/Tokyo"`, profile New York via `signInInNewYork`; no Routine or Places setup):
  - Today with a seeded class 12:00–13:30 shows "Lunch" after it with "Moved from 12:30pm".
  - Dragging a seeded Orbit event onto dinner's time moves dinner (desktop; skip on mobile with a reason).
  - Tap Lunch → "Skipped" → toast "Lunch skipped" → Undo → not skipped after reload.
  - Two seeded events in different buildings back to back → the second shows "Leave …, about 15 min" (or "you'd be late").
  - A notice with a fix: an Orbit event over the whole dinner window → "There's no time for dinner today" → tap the fix → toast with Undo → Undo restores the event's end.
  - Day-relative expectations computed in New York as `tests/e2e/tasks.spec.ts` does.
- [ ] **Step 2: Run** `pnpm test:e2e tests/e2e/autopilot.spec.ts`. Expected: FAIL, then implement the export and fix what the run finds.
- [ ] **Step 3: Docs:** TESTING.md lists the new suites; the parent spec gets the Stage 5 spec's §7 amendments.
- [ ] **Step 4: Run** `pnpm check && pnpm test:integration && pnpm test:e2e`. Expected: all PASS.
- [ ] **Step 5: Commit** `test(e2e): autopilot and notices; export and docs for Stage 5`.
