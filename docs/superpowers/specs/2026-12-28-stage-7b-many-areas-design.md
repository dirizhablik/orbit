# Stage 7b: any number of areas per event

Status: written 2026-12-28 from the developer's answers the same day; builder-checked; approved by the developer 2026-12-28.

## Why

This is redesign project 2 of 4 (agreed 2026-12-17: Orbit should be less tailored to one person and
less hardcoded). Today an event has a **main area** and at most **one** "Also counts for" area. Real
events often belong to more: "gym with Sam" is Health and Friends; "study group at the library with Sam"
is School and Friends. The cap of two is a rule Orbit imposes, not one the user has.

The developer also rejected the half-and-half split on Me (2026-12-28): "even if I went to the gym with my
friend for an hour it's still an hour of gym." An hour in several areas is a full hour in each.

## Goals

1. **An event has one main area and any number of extra areas** ("Also counts for"). The main area keeps
   its job: it colors the block, it's the first field in the editor, and it's what "Which area?" asks
   about first.
2. **Every area gets the event's full time, everywhere.** Area pages already do this. Me stops halving:
   bars, usual week, heatmap, trend lines, patterns and habits all count full time per area.
3. **The database still guarantees that an event's areas are the owner's own areas** (privacy rules),
   with a foreign key per extra area, as the one extra has today.
4. **Nothing the user already set is lost.** Every event's and every learned example's current extra area
   becomes its first entry in the new list.

## Non-goals

- AI-first Ask Orbit (project 3) and defaults for people who aren't students (project 4).
- Weights or percentages per area ("70% School, 30% Friends"). Full time in each is the rule.
- Showing every area on the calendar block. The block keeps the main area's color.
- Orbit guessing three or more areas from similarity alone (see §4).

## Anti-goals

- **A new cap.** Two columns becoming four is the same hardcoding. No fixed number of extras in the
  schema or the UI. (A Zod sanity cap at the trust boundary is fine, far above any real use; see
  "Left to the builder".)
- **Totals that pretend to be real time when they aren't.** Wherever Orbit means "how much of your week"
  (busiest weeks), it measures real time, each event once, not the sum of area hours.
- **Weakening ownership.** No list or array column that Postgres can't check.

## Approaches considered

| Approach | Trade-off | Decision |
| --- | --- | --- |
| **Main stays, extras become a list** | Keeps the block color, the editor's first field and "Which area?" as they are. | **Chosen** (developer, 2026-12-28). |
| All areas equal, like tags | No "first" area; needs a new color rule (stripes, or first picked); harder to read on a busy week. | Rejected by the developer. |
| **A. Join table**, one row per event and extra area | Postgres keeps checking each extra is the owner's area (composite foreign key, as today). The import, series-edit and restore RPCs must write and read the rows: more SQL. | **Chosen** (developer, 2026-12-28). |
| B. One `uuid[]` column on the event | Less SQL, but Postgres can't put a foreign key on array elements; ownership would need a trigger or app check, and one missed path leaks another user's area id. | Rejected. |
| More fixed columns (`also_2`, `also_3`) | Moves the cap from 2 to 4. | Rejected (anti-goal). |
| Keep the half split on Me (1/N) | Me's bars would add up to real time, but an hour of gym would read as 20 minutes when three areas share it. | Rejected by the developer. |

## The design

### 1. Storage (migration)

- New table `public.event_extra_areas (owner_id, event_id, life_area_id)`, primary key
  `(event_id, life_area_id)`:
  - `foreign key (owner_id, event_id) references events (owner_id, id) on delete cascade`
    (`events_owner_id_id_key` already exists for this);
  - `foreign key (owner_id, life_area_id) references life_areas (owner_id, id) on delete cascade`;
  - `owner_id references auth.users on delete cascade` (account deletion removes the rows);
  - RLS on, the four owner policies (`TO authenticated`, `(select auth.uid()) = owner_id`, `WITH CHECK`
    on insert/update), `revoke all from anon`, and the same revokes as `area_examples`;
  - an index on `life_area_id` (area pages and Me filter by area).
- New table `public.area_example_extras (owner_id, title, life_area_id)`, the same shape, keyed to
  `area_examples (owner_id, title)` with `on delete cascade`, so the guesser can learn a full list.
- **Data move** (the developer's local DB on 2026-12-28: 205 events with an extra, none of them without a
  main area; 0 examples with an extra): copy every non-null `events.also_life_area_id` and `area_examples.also_life_area_id`
  into the new tables (only where the row has a main area, the rule in §3), then drop both columns, their check constraints, foreign keys and index.
  The rollback comment recreates the columns and copies back one extra per row (it can only keep one;
  say so in the comment).
- An extra area can't be the event's main area. Postgres can't check this across two tables with a
  check constraint; the application layer refuses it (§3), and saves that change the main area remove it
  from the extras in the same write.
- `events_set_updated_at` lists area columns that aren't an edit; `also_life_area_id` leaves that list.
  Writing extras touches only the new table, so it never bumps `events.updated_at` (an import can still
  replace an imported event whose only change was its areas, as today).
- Applied locally with `supabase migration up`, **never `db:reset`** (the developer's real data). Then
  `pnpm db:types`.

### 2. RPCs that write events

Each one that names `also_life_area_id` today (migrations `20261216000000`, `20261217000000`, and the
`restore_event` / `apply_series_edit` versions they replace) must carry the list instead:

- **`import_events`**: new imported events get the guessed extras. Sync never rewrites an event it has
  already imported (seen import keys are skipped), so an imported event's extras are never touched by a
  later sync; no new work for that.
- **Canvas → Google swap keeps the user's areas** (a fix the developer added to 7b, 2026-12-28). When a
  Google event replaces an unedited Canvas copy of the same assignment (`replacements()` in
  `import-plan.ts`, the `p_replace` delete in `import_events`), the Google event takes over the Canvas
  copy's main area, extras and `area_set_by_user` **when the user set them** (`area_set_by_user` true).
  When Orbit only guessed them, the Google event keeps its own fresh guess, as today. This was already
  broken for the main area before 7b: choosing an area doesn't bump `updated_at`, so a sorted Canvas copy
  still counts as unedited and is deleted with its areas.
- **`apply_series_edit`**: an edit to "this and following" or "all" copies the series' extras to the new
  rows, as it copies the main area today.
- **`restore_event`** (Undo after delete): the restored event gets back its extras.

### 3. Domain and application

- `alsoLifeAreaId: LifeAreaId | null` becomes `alsoLifeAreaIds: readonly LifeAreaId[]` everywhere
  (`CalendarItem`, `Span`, `EventPatch`, drafts, pending saves, guesses, examples, Which-area rows).
  Empty means none. Order is not stored; anything that shows them lists them in the user's area order.
- **Rules** (one function, used by the editor, `edit-events`, the area answer and the import):
  no main area → no extras; extras are unique; the main area is never an extra; every id is the owner's
  (checked as `checkAreas` does today) and active, except one the event already had (an archived extra
  stays until the user removes it, as with the main area today).
- `countsTowardDay` (7a): unchanged rule, "counts unless every area it has is switched off", over the list.
- `ask.ts` (people's areas match an event if any of its areas match): over the list.

### 4. Guessing

- An **exact title** the user has sorted before brings back its full list (main and every extra), as
  long as each area is still active.
- Otherwise the guesser works as today and proposes **at most one** extra (People, similarity margin).
  Three similar-looking areas are mostly noise, and the user adds the rest in one click.
- Learning (`learnArea`) stores the full list in `area_example_extras`.
- "Which area?" on Today is unchanged in shape: it asks about the guessed main area and the guessed extra
  (0 or 1). Answer text names all of them ("Sorted into School, Friends and Health").

### 5. Editor

```
Area             [ School            ▾ ]
Also counts for  (Friends ×) (Health ×) (+ Add)
```

- "Area" stays a select. "Also counts for" becomes chips, each with an × (accessible name
  "Remove Friends"), and a "+ Add" button opening a menu of active areas that are neither the main area nor
  already chosen. With no areas left to add, "+ Add" is hidden. The row is hidden when there's no main
  area, as today.
- Picking a main area that is already an extra removes it from the extras. Clearing the main area clears
  the extras (as today).
- Works the same in the card and the side panel; saves on close, like every other field.

### 6. Me, Area pages, patterns

- Remove `Share` ("full" | "half") from `insights/domain/time.ts`: every per-area figure is full time.
  Me's bars, usual week, "so far", heatmap rows, trend lines, habits and `track` all count an event in
  each of its areas.
- **Busiest weeks** (the `crowded` pattern) ranks weeks by **real time**: each counting event once,
  not the sum of its areas.
- `withoutOff` (7a) becomes "drop switched-off areas from the list"; if the main area is off, the event
  still counts fully for its remaining areas.
- "Not counted" (7a) is unchanged: events whose every area is off.
- Me's copy doesn't promise that bars add up; nothing on Me shows them summed today, and nothing new will.

### 7. Export

The account export includes each event's extras (and each example's), so the export stays complete.

## Left to the builder

- Exact names of the new tables, functions and test files (the ones above are suggestions).
- How the RPCs receive the extras (a second `jsonb` argument, or a field in each event's JSON).
- The Zod sanity cap on the list at the trust boundary (my call: 50).
- Whether the editor's "+ Add" uses the existing `DropdownMenu` (likely) or another house component.
- Test layout, following the project's TDD rule (a failing test first).

## How we'll know it worked

- An event can be given School + Friends + Health in the editor. After a reload it still has all three,
  and the block is School's color.
- A 1-hour event in Health and Friends shows 1h more on both bars on Me and on both Area pages.
- A user's existing "Also counts for" values are all still there after the migration
  (checked against the local DB, never reset).
- RLS integration tests: one user can't read, add or point an extra at another user's event or area.
- A later sync, editing "all events" of a series, and Undo after delete all keep the extras.
- A Canvas assignment sorted into School + Friends, then replaced by its Google copy, is still School +
  Friends (and still marked as the user's choice); an unsorted one gets Orbit's fresh guess.
- Typing a title sorted before with three areas brings back all three.
- `pnpm check`, integration tests and the full e2e pass.
