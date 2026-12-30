# Stage 7b: Any Number of Areas per Event Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An event has one main area and any number of extra areas, every area gets the event's full
time, and the extras live in an owner-checked join table.

**Architecture:** First the one `alsoLifeAreaId` becomes a list `alsoLifeAreaIds` everywhere while
storage still holds at most one (behavior unchanged, compiler-driven). Then a migration moves the extras
into `event_extra_areas` / `area_example_extras` and the adapters switch to them. Then the features that
use more than one: full time on Me, exact-title guesses, editor chips, the Canvas → Google carry-over.

**Tech Stack:** Next.js 16 App Router, TypeScript, Zod, Supabase (Postgres + RLS, PostgREST embeds,
plpgsql RPCs), Vitest (unit, component, integration), Playwright.

**Spec:** `docs/superpowers/specs/2026-12-28-stage-7b-many-areas-design.md` (approved 2026-12-28).

## Global Constraints

- Branch `stage-7b/many-areas`. Merge to `main` only after the developer approves.
- **Never run `pnpm db:reset`** or anything that wipes the local DB (the developer's real data: 205 events
  with an extra area on 2026-12-28). Apply migrations with `supabase migration up`; then `pnpm db:types`.
- TDD: every behavior change starts with a failing test, run and seen failing.
- Never log titles, notes or other personal content; IDs and error codes only.
- No Claude attribution in commits or PRs.
- Field name everywhere: `alsoLifeAreaIds: readonly LifeAreaId[]` (empty = none). UI label stays
  "Also counts for". Order isn't stored; show extras in the user's area order.
- Rules for an event's areas: no main area → no extras; no duplicates; the main area is never an extra;
  each id is the owner's and active, except one the event already had (archived extras stay until removed).
- Zod sanity cap on the list at trust boundaries: `.max(50)`.
- Every area gets the event's full time. The only "how much of your week" figure (busiest weeks) uses
  real time: each counting event once (overlaps merged).
- Architecture rules (`.claude/rules/architecture.md`): domain is pure; components never import
  infrastructure.

## Review Focus

1. **Main area changed to one of the extras** (editor, Which area?, series "all events" edit): the
   extra disappears and is never saved alongside the main. Tests: Task 3 (trigger), Task 6 (editor).
2. **Main area cleared to "No area"** while extras exist: all extras go, in the UI and in the DB.
   Tests: Task 3 (trigger), Task 6 (editor).
3. **An archived extra** on an old event: still shown and saved; not offered in "+ Add"; can be removed.
   Test: Task 6.
4. **Undo after delete / Undo of a series edit** of an event with 3 extras: all 3 come back. Test: Task 3.
5. **A failed extras write after the row write** (two calls): the user sees "Couldn't save", the row's
   areas stay valid (DB triggers), nothing crashes. Test: Task 3 (repository rejects; editor shows the
   existing failure path, already covered by the editor's save-failure tests).

---

### Task 1: The list type, end to end, storage still one column

Behavior is unchanged in this task: storage still has `also_life_area_id`, so the adapters map
`[x]` ↔ `x` and refuse a list longer than 1. The compiler finds every place to change.

**Files:**
- Modify: `src/modules/events/domain/calendar.ts` (`CalendarItem.alsoLifeAreaIds`), `edit.ts`
  (`EventPatch`, `EventPatchSchema`, replace `alsoFits`), `counts.ts`
- Modify: `src/modules/insights/domain/{time,summaries,habits,track,patterns}.ts` (`Span.alsoLifeAreaIds`;
  keep `Share` and "half" for now, `sharesOf` splits 1/(1+n) under "half")
- Modify: `src/modules/area-guess/domain/{guess,unsure}.ts`, `application/{ports,use-cases}.ts`
  (`AreaExample.alsoLifeAreaIds`, `Guess.alsoLifeAreaIds` (0 or 1 entries), `UnsureRow.guessAlsoIds`)
- Modify: `src/modules/events/application/{ports,edit-events}.ts`, `src/modules/integrations/**`,
  `src/modules/tasks/application/schedule.ts`, `src/modules/assistant/application/ask.ts`
- Modify: `src/infrastructure/db/{mappers,event-repository,area-example-repository}.ts`
- Modify: `src/components/editor/{draft,pending,editor-provider,event-form,area-answer}.ts(x)`,
  `src/components/calendar/which-area.tsx`, `src/app/(app)/event-action.ts`
- Modify: every test fixture the compiler flags (`tests/unit/**`, `tests/component/**`, `tests/integration/**`)
- Test: `tests/unit/domain/areas-of.test.ts` (new)

**Interfaces:**
- Produces, in `src/modules/events/domain/edit.ts` (exported from the events domain index):
  - `extrasFor(main: LifeAreaId | null, extras: readonly LifeAreaId[]): LifeAreaId[]`: `[]` when
    `main` is null; drops `main` and duplicates; keeps the given order.
  - `EventPatch.alsoLifeAreaIds?: readonly LifeAreaId[]`; schema
    `z.array(LifeAreaIdSchema).max(50)`, refined: when present, `lifeAreaId` is present, and the list
    equals `extrasFor(lifeAreaId, list)` (no main, no duplicates, empty when main is null).
- Produces, in `src/modules/events/domain/counts.ts`:
  `areaIdsOf(x: { lifeAreaId: LifeAreaId | null; alsoLifeAreaIds: readonly LifeAreaId[] }): LifeAreaId[]`:
  main first, then extras, no nulls. Use it wherever code builds `[lifeAreaId, alsoLifeAreaId]`
  (counts, summaries `withoutOff`/not-counted, habits, track, patterns, ask).
- `checkAreas` in `edit-events.ts` checks the main and every extra (owner's, active); ids the event
  already has (main or extras) pass even when archived.
- Every mapper that builds event JSON for an RPC (`newEventToJson`, the restore and series-write
  mappers) carries the list; in this task as `also_life_area_id: ids[0] ?? null`, in Task 3 as
  `extra_area_ids`.
- `withoutOff(s, off)` in summaries: extras minus off; if the main is off, the first remaining extra
  becomes main (same meaning as 7a, for a list).

- [ ] **Step 1: Write the failing test** `tests/unit/domain/areas-of.test.ts`:

```ts
it("extrasFor drops the main, duplicates, and everything without a main", () => {
  expect(extrasFor(A, [B, A, C, B])).toEqual([B, C]);
  expect(extrasFor(null, [B])).toEqual([]);
});
it("areaIdsOf lists the main first, then the extras", () => {
  expect(areaIdsOf({ lifeAreaId: A, alsoLifeAreaIds: [B, C] })).toEqual([A, B, C]);
  expect(areaIdsOf({ lifeAreaId: null, alsoLifeAreaIds: [] })).toEqual([]);
});
it("EventPatchSchema refuses an extra that is the main, a duplicate, or extras without lifeAreaId", () => {
  expect(EventPatchSchema.safeParse({ lifeAreaId: A, alsoLifeAreaIds: [A] }).success).toBe(false);
  expect(EventPatchSchema.safeParse({ lifeAreaId: A, alsoLifeAreaIds: [B, B] }).success).toBe(false);
  expect(EventPatchSchema.safeParse({ alsoLifeAreaIds: [B] }).success).toBe(false);
  expect(EventPatchSchema.safeParse({ lifeAreaId: A, alsoLifeAreaIds: [B, C] }).success).toBe(true);
});
```

- [ ] **Step 2: Run it, expect FAIL** (`pnpm vitest run tests/unit/domain/areas-of.test.ts`: not exported).
- [ ] **Step 3: Implement** `extrasFor`, `areaIdsOf`, the schema; then rename `alsoLifeAreaId` →
  `alsoLifeAreaIds` through every file `pnpm typecheck` flags. Adapters: read
  `also_life_area_id === null ? [] : [it]`; write `ids[0] ?? null`, and throw
  `DomainError("invalid_input", …)` if `ids.length > 1` (temporary; Task 2 removes it). `answerNames`
  joins with commas and a final "and" ("School, Friends and Health").
- [ ] **Step 4: Run `pnpm check` and `pnpm test:integration`, expect all pass** (fixtures updated; no
  behavior changed).
- [ ] **Step 5: Commit** `refactor(areas): an event's extra areas are a list`.

---

### Task 2: Migration: the join tables and the data move

**Files:**
- Create: `supabase/migrations/20261228000000_extra_areas.sql`
- Modify: `src/infrastructure/db/database.types.ts` (`pnpm db:types`)
- Test: `tests/integration/extra-areas-rls.test.ts` (new)

**Interfaces:**
- Produces tables `public.event_extra_areas (owner_id, event_id, life_area_id)` PK
  `(event_id, life_area_id)` and `public.area_example_extras (owner_id, title, life_area_id)` PK
  `(owner_id, title, life_area_id)`, foreign keys and RLS exactly as spec §1 (owner policies
  `TO authenticated`, `WITH CHECK`; `revoke all … from anon`; the `area_examples` revokes; index on
  `life_area_id`).
- Produces RPCs (security invoker, `set search_path = ''`, owner from `auth.uid()`):
  - `set_event_extras(p_event_ids uuid[], p_area_ids uuid[]) returns void`: for each listed event the
    caller owns, replace its extras with `p_area_ids` minus that event's main (empty when it has no main).
  - `set_example_extras(p_title text, p_area_ids uuid[]) returns void`: same for one example.
- Produces triggers:
  - `event_extra_areas` before insert/update: raise `22023` if the event has no main area or the row's
    area is the main.
  - `events` after update of `life_area_id`: delete extras equal to the new main; delete all when null.
- Keeps `also_life_area_id` columns in this task (Task 3 drops them), but copies them in:
  `insert … select owner_id, id, also_life_area_id … where also_life_area_id is not null and
  life_area_id is not null on conflict do nothing` (same for `area_examples`).

- [ ] **Step 1: Write failing integration tests** in `tests/integration/extra-areas-rls.test.ts`
  (use `helpers.ts` users A and B):
  - `"a user can't read another user's extras"`: B's select on `event_extra_areas` returns `[]`.
  - `"an extra can't point at another user's area or event"`: A inserting B's area id → FK error;
    A inserting with B's event id → FK error.
  - `"an extra equal to the main, or on an event without a main, is refused"`: error code `22023`.
  - `"changing the main to an extra removes it; clearing the main removes all"`.
  - `"set_event_extras replaces the list and skips the main"`: `[A2, A3, main]` → rows `{A2, A3}`.
  - The data copy is checked on the real local DB in Step 4, not in a test.
- [ ] **Step 2: Run `pnpm test:integration -- extra-areas`, expect FAIL** (tables don't exist).
- [ ] **Step 3: Write the migration** (header comment: what and why, and a rollback: drop the triggers,
  functions and both tables; the old columns still hold the first extra until Task 3).
- [ ] **Step 4: Apply and check the copy on the real local DB:** `supabase migration up`, then
  `docker exec <supabase_db container> psql -U postgres -Atc "select count(*) from public.event_extra_areas"`.
  Expected: `205` (or the current count of events with `also_life_area_id`, same query on `events`).
  **Never `db:reset`.** Then `pnpm db:types`.
- [ ] **Step 5: Run `pnpm test:integration`, expect all pass; `pnpm typecheck` passes.**
- [ ] **Step 6: Commit** `feat(db): event_extra_areas and area_example_extras, owner-checked`.

---

### Task 3: Adapters and RPCs use the tables; drop the old columns

**Files:**
- Create: `supabase/migrations/20261228000001_extra_areas_in_rpcs.sql`
- Modify: `src/infrastructure/db/{mappers,event-repository,area-example-repository,import-repository}.ts`,
  `database.types.ts`
- Test: `tests/integration/{event-editing,orbit-events,area-example-repository,integrations-repositories}.test.ts`

**Interfaces:**
- Event JSON passed to `import_events`, `apply_series_edit` (`row` and `fields`) and `restore_event`
  carries `extra_area_ids: string[]` (not a column; `jsonb_populate_record` ignores it). Each RPC writes
  the rows after the event row: insert → insert extras; update → if `fields ? 'extra_area_ids'`, replace.
- Migration: re-copy any `also_life_area_id` not yet copied (`on conflict do nothing`), then drop both
  `also_life_area_id` columns with their checks, FKs and index; remove it from
  `events_set_updated_at`'s `area_cols`; replace the three RPC bodies (copied from
  `20261216000000_area_columns_in_event_rpcs.sql` and `20261217000000_import_events_area_columns.sql`,
  minus `also_life_area_id`, plus the extras writes). Rollback comment: re-add the columns, copy one
  extra per row back, re-run the old RPC bodies.
- `event-repository.ts`: one constant `EVENT_SELECT = "*, event_extra_areas(life_area_id)"` used by
  every events read that maps whole rows; `rowToEvent` reads `row.event_extra_areas`. `insert` and
  `update` write the row, then call `set_event_extras` when the fields include `alsoLifeAreaIds`.
  `setAreas` groups by `[main, extras, guess]` as now, then `set_event_extras` per group.
- `area-example-repository.ts`: select `"…, area_example_extras(life_area_id)"`; `upsert` then
  `set_example_extras`.
- Remove Task 1's "more than one" throw.

- [ ] **Step 1: Write failing integration tests:**
  - event-editing: `"an event keeps three extras through update, a series 'all events' edit, and Undo of both"`.
  - orbit-events: `"Undo after delete restores all extras"` (restore_event).
  - integrations-repositories: `"import_events writes each new event's extras"`.
  - area-example-repository: `"an example stores and lists three extras"`.
  - event-editing: `"a failed extras write rejects the save and leaves valid areas"` (call
    `update` with an extra id of another user: rejects with `DomainError`; the row's main is saved and
    its extras don't include the main).
- [ ] **Step 2: Run `pnpm test:integration`, expect those FAIL.**
- [ ] **Step 3: Migration + adapter changes above.** `supabase migration up`, then `pnpm db:types`.
  Before applying, recount `events` rows with `also_life_area_id`; after, the same count of events has
  rows in `event_extra_areas`.
- [ ] **Step 4: Run `pnpm test:integration` and `pnpm check`, expect all pass.**
- [ ] **Step 5: Commit** `feat(areas): extras stored as rows; series edits, imports and Undo keep them`.

---

### Task 4: Full time in every area; busiest weeks in real time

**Files:**
- Modify: `src/modules/insights/domain/{time,summaries,patterns}.ts`
- Test: `tests/unit/domain/{insights-time,insights-summaries,insights-patterns}.test.ts`

**Interfaces:**
- Remove `Share` and every `share` parameter; `sharesOf` → each of `areaIdsOf(span)` (or `[null]`)
  with weight 1.
- Produces in `time.ts`: `weeklyRealMinutes(spans: readonly Span[], weeks: readonly LocalDate[], now: Instant): number[]`:
  per week, the union of the spans' minutes up to `now` (overlaps merged, each event once).
- `patterns.ts` `crowded`: rank weeks by `weeklyRealMinutes`, not by summing area minutes.

- [ ] **Step 1: Write failing tests:**
  - insights-summaries: `"a 1-hour event in Health and Friends adds 1h to both bars on Me"` (`bars`
    for both areas `thisWeek === 60`; also the heatmap rows).
  - insights-time: `"weeklyRealMinutes counts a 3-area hour once and merges overlaps"`
    (one 60-minute span in 3 areas + an overlapping 30 minutes → `[90]`).
  - insights-patterns: `"busiest weeks rank by real time, not by area sums"`: week 1 has 3h of
    single-area events, week 2 has 2h each in 3 areas; week 1 ranks busier.
- [ ] **Step 2: Run them, expect FAIL** (Me shows 30m; `weeklyRealMinutes` missing).
- [ ] **Step 3: Implement.** Update existing tests that asserted halves to full time.
- [ ] **Step 4: `pnpm check`, expect pass.**
- [ ] **Step 5: Commit** `feat(me): every area gets an event's full time; busiest weeks are real time`.

---

### Task 5: Guessing brings back a sorted title's full list

**Files:**
- Modify: `src/modules/area-guess/domain/guess.ts`, `application/use-cases.ts`
- Test: `tests/unit/domain/area-guess.test.ts`, `tests/unit/application/area-guess.test.ts`

**Interfaces:**
- `guess()` exact-title step returns the example's main and every active extra (archived ones dropped);
  every other path still returns at most one extra.
- `learnArea` / the area answer store the full list (`AreaExample.alsoLifeAreaIds`).
- The answer action's Zod schema takes `alsoLifeAreaIds: z.array(LifeAreaIdSchema).max(50)` with the
  same refinement as `EventPatchSchema`.

- [ ] **Step 1: Write failing tests:**
  - domain: `"an exact title brings back its main and all three extras, minus archived ones"`.
  - domain: `"a similar title still guesses at most one extra"`.
  - application: `"sorting an event into four areas teaches all four"` (fake examples repo receives
    `alsoLifeAreaIds` of length 3).
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: `pnpm check`, expect pass.**
- [ ] **Step 5: Commit** `feat(guess): a title sorted before brings back all its areas`.

---

### Task 6: Editor: "Also counts for" chips

**Files:**
- Create: `src/components/editor/extra-areas-field.tsx`
- Modify: `src/components/editor/event-form.tsx`
- Test: `tests/component/event-areas.test.tsx`

**Interfaces:**
- `ExtraAreasField({ areas, main, value, onChange, labelId }: { areas: readonly LifeArea[]; main: LifeAreaId; value: readonly LifeAreaId[]; onChange(next: LifeAreaId[]): void; labelId: string })`.
  Chips in the user's area order, each with an × button named `Remove <name>`; a `+ Add` button
  (accessible name "Add an area this also counts for") opening the house `DropdownMenu` with active areas
  that are neither `main` nor in `value`; hidden when none are left.
- `event-form.tsx`: the "Also counts for" row renders `ExtraAreasField` (only when a main is set);
  picking a main calls `change({ lifeAreaId, alsoLifeAreaIds: extrasFor(lifeAreaId, draft.alsoLifeAreaIds) })`.

- [ ] **Step 1: Write failing component tests:**
  - `"adds School, Friends and Health; closing saves all three"` (`actions.update` called once with
    `patch: { lifeAreaId: School, alsoLifeAreaIds: [Friends, Health] }`).
  - `"× removes an extra; picking an extra as the main removes it from the extras"`.
  - `"clearing the main hides the row and saves no extras"`.
  - `"an archived extra still shows and can be removed, but isn't offered in + Add"`.
  - `"+ Add is hidden when every active area is chosen"`.
- [ ] **Step 2: Run `pnpm vitest run --project component tests/component/event-areas.test.tsx`, expect FAIL.**
- [ ] **Step 3: Implement.** Check the card at 340px wide: chips wrap, no overflow.
- [ ] **Step 4: `pnpm check`, expect pass.**
- [ ] **Step 5: Commit** `feat(editor): Also counts for takes any number of areas`.

---

### Task 7: The Canvas → Google swap keeps the user's areas

**Files:**
- Modify: `src/modules/integrations/domain/import-plan.ts`, `application/import.ts`
- Test: `tests/unit/domain/import-plan.test.ts`, `tests/unit/application/sync.test.ts`

**Interfaces:**
- `canvasCandidates` items gain `areas: { lifeAreaId: LifeAreaId | null; alsoLifeAreaIds: LifeAreaId[] } | null`
  (non-null only when the Canvas event has `areaSetByUser`).
- When a **one-off** Google event replaces a candidate with `areas`, its created event takes those
  areas with `areaSetByUser: true, areaGuess: null` (first such candidate wins). A **series** replacing
  Canvas copies keeps its fresh guess (my call: one series can't take one assignment's areas).
- `withGuesses` skips events with `areaSetByUser: true`.

- [ ] **Step 1: Write failing tests:**
  - import-plan: `"a Google one-off replacing a sorted Canvas copy takes its main and extras, as the user's"`.
  - import-plan: `"replacing an unsorted Canvas copy keeps the Google event's own areas"`.
  - sync: `"withGuesses never overwrites areas the user set"`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: `pnpm check` and `pnpm test:integration`, expect pass.**
- [ ] **Step 5: Commit** `fix(import): a Google copy keeps the areas you gave its Canvas copy`.

---

### Task 8: End to end and export

**Files:**
- Modify: `tests/e2e/areas-me.spec.ts` (or the e2e file that covers the editor's areas)
- Test: `tests/integration/account.test.ts`

- [ ] **Step 1: Write failing tests:**
  - e2e: `"an event in School, Friends and Health keeps all three after a reload, and a 1-hour one adds 1h to each on Me"`.
  - account integration: `"the export lists each event's and each example's extras"`.
- [ ] **Step 2: Run, expect FAIL where not already covered** (the export may already pass through the
  mappers; if it passes at once, keep it as a guard and say so in the commit).
- [ ] **Step 3: Fix whatever fails.**
- [ ] **Step 4: Run `pnpm check`, `pnpm test:integration`, full `pnpm test:e2e`; expect all pass.**
- [ ] **Step 5: Commit** `test(7b): many areas end to end; export keeps extras`.
