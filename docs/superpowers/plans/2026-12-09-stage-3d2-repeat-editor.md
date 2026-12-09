# Stage 3d-2: The Repeat Editor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Create and change repeats in Orbit's card without Google: Google's presets, a Custom… dialog,
a one-off made repeating, a series stopped.

**Architecture:** Presets and the stop plan are pure domain (`repeat-presets.ts`, `series-edit.ts`).
`EventPatch` and the new-event input gain an optional `rule`. The application sends every repeat change
through the existing `apply_series_edit` as `SeriesWrite`s, so Undo is `invertWrites` as in 3d-1. The
card's Repeats row becomes a select; Custom… opens a Radix dialog. A rule change on an occurrence asks the
3d-1 scope question without "This event".

**Tech Stack:** Next.js 16, React 19, Supabase Postgres (`apply_series_edit`, no new migration expected),
Vitest + Testing Library (jsdom), Playwright.

**Spec:** `docs/superpowers/specs/2026-12-08-stage-3d-repeats-design.md` (§5.2 "Making a one-off repeat",
"Stopping a series", "A new repeat rule"; §5.5; §5.6). Builds on 3d-1
(`docs/superpowers/plans/2026-12-08-stage-3d1-scopes.md`).

## Global Constraints

- Preset labels, in this order, as Google words them (spec §5.5): `Does not repeat` · `Daily` ·
  `Weekly on Tuesday` · `Monthly on the second Tuesday` · `Monthly on the last Tuesday` (see Task 2) ·
  `Monthly on day 8` · `Annually on December 8` · `Every weekday (Monday to Friday)` · `Custom…`.
  Ordinals: first, second, third, fourth, last. Every preset rule has interval 1 and ends never.
- A rule that matches no preset shows as one more option, labelled with `describeRule`, placed right above
  `Custom…`, and selected.
- Custom dialog copy: title `Custom recurrence`; `Repeat every` [number] [`day`/`week`/`month`/`year`,
  plural `days`/`weeks`/`months`/`years` when the number is above 1]; `Repeat on` with seven toggles shown
  `M T W T F S S` (accessible names `Monday` … `Sunday`, Monday first); for months a select of
  `Monthly on day 8` / `Monthly on the second Tuesday` (/ `Monthly on the last Tuesday`); `Ends` with
  radios `Never`, `On` [date], `After` [number] `occurrences`; buttons `Cancel`, `Done`.
  Errors: `Pick at least one day.` · `Must end on or after the start.` · `Enter a number from 1 to 999.`
  (interval) · `Enter a number from 1 to 5000.` (count). `Done` is disabled while any error shows.
- Toasts: a one-off made repeating `Event now repeats`; a series stopped `Event no longer repeats`;
  a rule change on an occurrence uses 3d-1's `This and following events updated` / `All events updated`;
  a new event created repeating keeps `Event added`.
- A rule change on an occurrence asks with `seriesOnly: true` (no "This event"); on the first occurrence
  only `All events` shows. `Does not repeat` on an occurrence never asks.
- A rule's `until` travels from the client as a `LocalDate` (the date the user picked). The application
  turns it into the end of that local date in the event's zone for a timed event (3d-1's "a timed UNTIL is
  the end of its local date"), and keeps the date for an all-day event.
- New weekly rules take `weekStart` from the profile's `weekStartsOn` (`monday` → `MO`, `sunday` → `SU`).
- A rule whose days don't include the start (Weekly on Tuesday changed to Wednesdays, a one-off on Tuesday
  made to repeat on Mon/Wed) moves the start to the first date the rule produces on or after it
  (spec §5.2, "A new repeat rule").
- Never run `pnpm db:reset`. If a migration turns out to be needed: `pnpm exec supabase migration up`, then
  `pnpm db:types`.
- Domain stays pure; components never import infrastructure; no titles or notes in logs (project rules).

## Review Focus

1. **Custom weekly days that skip the start's weekday** (a Tuesday one-off made to repeat Mon/Wed): the event
   moves to Wednesday, and nothing is left on Tuesday. Task 4 pins it for update and create.
2. **Does not repeat on the first occurrence:** the whole series becomes one event at the chosen date, with
   the card's changes. Undo brings back the series and every exception. Tasks 3 and 4 pin it.
3. **Ends On a date for a timed series:** the occurrence on that date still shows; the next one doesn't.
   This holds when the profile's zone differs from the event's zone. Task 4 pins it.
4. **A series whose rule the card doesn't know** (item.repeat is "Repeating event", item.rule is null): the
   Repeats row stays read-only text, and nothing crashes. Task 5 pins it.
5. **Invalid Custom input** (no day picked, interval 0 or blank, count 0, an end before the start): `Done`
   is disabled and the message shows, and nothing reaches the draft. Task 6 pins it.

---

### Task 1: Carry-overs from 3d-1

**Files:**
- Modify: `src/modules/events/domain/series-edit.ts` (`reshape`, about lines 330-360; `placeAt` callers)
- Modify: `docs/superpowers/specs/2026-12-08-stage-3d-repeats-design.md` (§5.2 This and following)
- Test: `tests/unit/domain/series-edit.test.ts`

- [ ] **Step 1: Write the failing tests**
  - `"a daily moved exception switched to all day, This and following, starts the new series where it was shown"`
    Daily 10–11am series from 2026-12-09 (America/New_York). The 2026-12-16 occurrence is an exception
    moved to 2026-12-17. Switch it to all day on 2026-12-17, This and following. The new series' timing is
    `{ kind: "all_day", startDate: "2026-12-17", endDate: "2026-12-18" }`. Today it starts on 2026-12-16
    because the new `if (split && weekly …)` line joined the `else if` chain.
- [ ] **Step 2: Run** `pnpm vitest run tests/unit/domain/series-edit.test.ts`. Expect: FAIL (1).
- [ ] **Step 3: Implement**
  - Make the `if (split && weekly && !shapeChanged && first > start) first = start;` line a statement of
    its own after the `if/else if` chain, so the chain's branches don't run for splits.
  - Add a `shortcut:` comment where `placeAt` takes the wall time from the target: a split on the
    spring-forward day of a series inside the skipped hour (2:30am) carries the pushed 3:30am forward,
    because a stored start is an instant and can't hold a skipped wall time. Upgrade it if starts ever
    store a wall time.
- [ ] **Step 4: Amend the spec.** In §5.2 This and following, add, marked *(amended during the build)*:
  - a moved exception whose change keeps its shown day stays an exception of the new series there, not
    dropped;
  - a cut on or before the series' first occurrence is planned as All events;
  - a weekly move to a later day starts the new series at the chosen date, so the dates in between stay.
- [ ] **Step 5: Run** the test file. Expect: PASS. Then run `pnpm check`. Expect: clean.
- [ ] **Step 6: Commit** `fix(events): a split keeps its shown day; spec catches up`

### Task 2: Presets from a start date

**Files:**
- Create: `src/modules/events/domain/repeat-presets.ts` (export from `index.ts`)
- Test: `tests/unit/domain/repeat-presets.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type PresetId = "none" | "daily" | "weekly" | "monthly-nth" | "monthly-last" | "monthly-day"
    | "yearly" | "weekdays";
  export interface RepeatPreset { id: PresetId; label: string; rule: RepeatRule | null }
  export function weekStartOf(weekStartsOn: "monday" | "sunday"): Weekday;
  export function repeatPresets(start: LocalDate, weekStart: Weekday): RepeatPreset[];
  export function presetOf(rule: RepeatRule | null, start: LocalDate): PresetId | "custom";
  ```

- [ ] **Step 1: Write the failing tests**
  - `"2026-12-08 (a Tuesday) gives Google's list"`: labels equal, in order, `Does not repeat`, `Daily`,
    `Weekly on Tuesday`, `Monthly on the second Tuesday`, `Monthly on day 8`, `Annually on December 8`,
    `Every weekday (Monday to Friday)`. Rules: the weekly rule's `days` is `["TU"]` and its `weekStart`
    is the one passed in; monthly-nth is `{ kind: "weekday", nth: 2, day: "TU" }`; weekdays has
    `days: ["MO","TU","WE","TH","FR"]`.
  - `"a fifth weekday offers last instead"`: 2026-12-29 (the fifth Tuesday) offers
    `Monthly on the last Tuesday` (nth -1) and no nth option.
  - `"a fourth weekday that is also the last offers both"`: 2026-11-26 (the fourth and last Thursday)
    gives `Monthly on the fourth Thursday` followed by `Monthly on the last Thursday`; 2026-12-24 (a
    fourth Thursday with a fifth after it) offers only `Monthly on the fourth Thursday`.
  - `"month and year ends"`: 2026-01-31 gives `Monthly on day 31` and `Annually on January 31`;
    2028-02-29 gives `Annually on February 29`.
  - `presetOf`:
    - each preset's rule maps back to its id;
    - `null` maps to `"none"`;
    - a weekly rule with `interval: 2` maps to `"custom"`;
    - a weekly Tuesday rule with a different `weekStart` still maps to `"weekly"` (week start doesn't
      matter at interval 1);
    - any rule with `end` other than never maps to `"custom"`;
    - weekly `["TU","TH"]` maps to `"custom"`.
- [ ] **Step 2: Run** `pnpm vitest run tests/unit/domain/repeat-presets.test.ts`. Expect: FAIL.
- [ ] **Step 3: Implement.**
  - Labels are built by hand like `describeRule` (no machine-zone Intl). Reuse its day and month name
    tables: export them from `recurrence.ts` rather than copying them.
  - nth is `Math.ceil(day / 7)`. "Last" applies when `day + 7` is past the month's end.
- [ ] **Step 4: Run.** Expect: PASS. Then `pnpm check`.
- [ ] **Step 5: Commit** `feat(events): Google's repeat presets from a start date`

### Task 3: Stopping a series, and a start that sits on its rule

**Files:**
- Modify: `src/modules/events/domain/series-edit.ts`, `src/modules/events/domain/recurrence.ts`
- Test: `tests/unit/domain/series-edit.test.ts`, `tests/unit/domain/recurrence.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface StopEdit { series: StoredEvent; exceptions: StoredEvent[]; chosen: Occurrence;
    fields: SeriesFields; newId: EventId }   // fields never holds rule
  export function planStopSeries(edit: StopEdit): SeriesWrite[];
  export function startOnRule(timing: EventTiming, rule: RepeatRule): EventTiming; // recurrence.ts
  ```

- [ ] **Step 1: Write the failing tests** (exact `toEqual` writes, fixtures as in the 3d-1 tests)
  - `startOnRule`:
    - a Tuesday 2026-12-08 10–11am America/New_York with weekly `["MO","WE"]` moves to Wed 2026-12-09
      10–11am, keeping the length;
    - a start the rule already produces is returned unchanged;
    - all day: 2026-12-08..09 with weekly `["FR"]` moves to 2026-12-11..12;
    - DST: a 9am start on Fri 2027-03-12 with weekly `["MO"]` lands on 2027-03-15 at 9am EDT.
  - `planStopSeries`:
    - `"stopping a middle occurrence ends the series the day before and keeps the chosen as a one-off"`:
      weekly Mon/Wed/Fri "Class" from 2026-12-07, stopped on Wed 2026-12-16 with a title change. Writes:
      - the series rule gets `end: { kind: "until", until: <2026-12-15 23:59:59 NY> }`;
      - every exception with an original date on or after 2026-12-16 is deleted, including a cancelled one
        on 2026-12-18 and the chosen date's own exception if there is one;
      - an earlier exception on 2026-12-09 stays;
      - one insert with `id: newId`, `rule: null`, `recurringEventId: null`, `originalStart: null`, the
        chosen timing and the new title.
    - `"a chosen exception's own values are the one-off's base"`: an exception moved to 2026-12-17 3pm,
      stopped with no other change, gives an insert at 2026-12-17 3pm with the exception's title/notes.
    - `"stopping the first occurrence turns the series row into the one-off"`: an update of the series row
      to `rule: null` plus the card's fields, every exception deleted, and no insert.
    - `"a COUNT rule becomes UNTIL"`: count 10, stopped at the 4th occurrence, gives UNTIL the day before
      the 4th.
    - `"all day"`: UNTIL is the date before, as a `LocalDate`.
    - `"invertWrites restores every row"`: applying the plan and then its inverse to `tableOf(...)` gives
      the original rows (as the 3d-1 round-trip test does).
  - Order: deletes of exceptions come before the series update in the list, so a series never loses its
    rule while it still has exceptions.
- [ ] **Step 2: Run** both files. Expect: FAIL.
- [ ] **Step 3: Implement** `startOnRule` (with `firstRuleDate`, keeping the wall time in the event's zone
  and the length) and `planStopSeries` (reusing 3d-1's `endOfDay`, `countBefore` and the exception key
  helpers). Remove the `throw new Error("Stopping a series is not a scope edit")` path only if the new
  function replaces its caller. `planSeriesEdit` still refuses `rule: null`.
- [ ] **Step 4: Run.** Expect: PASS. Then `pnpm check`.
- [ ] **Step 5: Commit** `feat(events): plan stopping a series; a start moves onto its rule`

### Task 4: Repeat changes through the use cases

**Files:**
- Modify: `src/modules/events/domain/edit.ts`
  - `EventPatch` gains `rule?: RepeatRule | null`;
  - `EventPatchSchema` gains `rule: RepeatRuleSchema.nullable()`;
  - `NewEventInputSchema` gains `rule: RepeatRuleSchema.optional()`.
- Modify: `src/modules/events/application/edit-events.ts`
- Modify: `src/modules/events/domain/calendar.ts`: `CalendarItem.rule: RepeatRule | null`, the series'
  rule for occurrences and exceptions, null for one-offs and when the series isn't loaded.
- Modify: every `CalendarItem` literal in `src` and `tests` (add `rule: null` where meant).
- Test: `tests/unit/application/edit-events.test.ts`, `tests/unit/domain/calendar.test.ts`,
  `tests/integration/event-editing.test.ts`

**Interfaces:**
- Consumes: `planStopSeries`, `startOnRule` (Task 3); `planSeriesEdit` and `invertWrites` (3d-1).
- Produces: the update action input `{ target, patch: { …, rule? }, scope? }` and the create input
  `{ …, rule? }`. Both return `{ undo: { kind: "series", writes } }` whenever a rule is involved.

- [ ] **Step 1: Write the failing tests** (application, against the fake repository)
  - `"a one-off made weekly gets the rule; Undo makes it a one-off again"`: update `{ target: event,
    patch: { rule: weekly TU } }`. The row has the rule, and Undo (series kind) restores `rule: null`.
  - `"a Tuesday one-off made Mon/Wed moves to Wednesday"` (Review Focus 1). Do the same for create.
  - `"Ends On a date is the end of that date in the event's zone"` (Review Focus 3):
    - Profile zone Europe/London, event zone America/New_York, `until: "2026-12-16"`.
    - The stored until is `2026-12-17T04:59:59.000Z`.
    - Expanding it shows the 12-16 occurrence and not the 12-17 one.
  - `"Does not repeat on an occurrence stops the series"` (no scope). It sends `planStopSeries` writes,
    and Undo restores the series and its exceptions (Review Focus 2, including the first occurrence).
  - `"a rule change on an occurrence needs following or all"`: scope `all` goes through `planSeriesEdit`
    with `fields.rule`, while scope `this` or none with a non-null rule is refused as invalid input.
  - `"a new event created repeating"`: the row is stored with the rule (start on its rule), and Undo is
    `{ kind: "series", writes: [{ op: "delete", id }] }`.
  - Untouched: `Undo never deletes a series` and `Undo never patches a series` still refuse patch/delete
    undos of series rows.
  - calendar: `"occurrences and exceptions carry the series' rule"`, and `"rule is null when the series
    isn't loaded"`.
  - Integration (local Supabase):
    - create weekly, then stop at the third occurrence, then Undo, through `apply_series_edit`;
    - a one-off made repeating, then Undo;
    - a second user can't stop another user's series.
- [ ] **Step 2: Run** `pnpm vitest run tests/unit/application/edit-events.test.ts tests/unit/domain/calendar.test.ts`.
  Expect: FAIL.
- [ ] **Step 3: Implement.** Routing in `updateEvent`, in this order:
  1. a series row targeted directly: refused, as today;
  2. an occurrence or exception with `patch.rule === null` and scope absent or `this`: stop;
  3. `patch.rule` non-null on an occurrence: scope `following`/`all`, otherwise invalid;
  4. a stored one-off with a non-null `patch.rule`: one `update` write with `rule`, the moved timing and
     the other fields, applied with `applySeriesWrites`, Undo by `invertWrites`;
  5. `patch.rule === null` on a one-off: drop the key (nothing to stop).

  `toFields` turns a `LocalDate` until into the instant for timed events (Global Constraints).
- [ ] **Step 4: Run** the unit files, then `pnpm test:integration`. Expect: PASS. Then `pnpm check`.
- [ ] **Step 5: Commit** `feat(events): make, change and stop repeats through the use cases`

### Task 5: The Repeats select in the card

**Files:**
- Modify: `src/components/editor/draft.ts` (`Draft.rule: RepeatRule | null`; `draftFrom` takes
  `item.rule`; `patchOf` adds `patch.rule` when `formatRule` differs, or null vs set)
- Modify: `src/components/editor/event-form.tsx` (the Repeats row)
- Modify: `src/components/editor/editor-provider.tsx` (`weekStartsOn` prop; the ask)
- Modify: `src/app/(app)/layout.tsx` (passes `profile.preferences.weekStartsOn`)
- Test: `tests/component/event-card.test.tsx`, `tests/component/editor-provider.test.tsx`,
  `tests/unit/editor-draft.test.ts` (or wherever `patchOf` is tested today)

**Interfaces:**
- Consumes: `repeatPresets`, `presetOf`, `weekStartOf` (Task 2); `CalendarItem.rule` (Task 4).
- Produces: `EventForm` renders a `<select aria-label="Repeats">`. Choosing `Custom…` calls an
  `onCustom()` prop (Task 6 supplies the dialog; in this task it may be a no-op that keeps the previous
  choice selected).

- [ ] **Step 1: Write the failing tests**
  - `"a new event's Repeats lists Google's presets for its start"`: the labels from Task 2 for the draft's
    start date, plus `Custom…`.
  - `"a weekly series shows Weekly on Tuesday selected"`; `"an every-2-weeks series shows its describeRule
    text selected above Custom…"`.
  - `"an occurrence whose series isn't loaded shows read-only text"` (Review Focus 4).
  - `"changing the start date relabels the presets"`. The selected preset follows the new start only
    while it is a preset. A custom rule stays as it is.
  - Provider:
    - `"a one-off made Daily saves without asking, toast Event now repeats"`;
    - `"Does not repeat on an occurrence saves without asking, toast Event no longer repeats"`;
    - `"a rule change on an occurrence asks without This event; All events sends scope all"`;
    - `"on the first occurrence only All events shows"`;
    - `"a new event created Weekly sends rule and toasts Event added"`.
- [ ] **Step 2: Run** the three files. Expect: FAIL.
- [ ] **Step 3: Implement.**
  - The select's value is the preset id, `custom-current` for a non-preset rule, or `custom`.
  - `closeAndSave` adds `patch.rule !== undefined && patch.rule !== null` to `seriesOnly`. A stop
    (`patch.rule === null` on an occurrence) skips the question and saves with no scope.
- [ ] **Step 4: Run.** Expect: PASS. Then `pnpm check`.
- [ ] **Step 5: Commit** `feat(editor): choose a repeat from Google's presets`

### Task 6: Custom… dialog

**Files:**
- Create: `src/components/editor/repeat-dialog.tsx` (Radix Dialog, styled like `scope-dialog.tsx`)
- Modify: `src/components/editor/event-form.tsx` (opens it on `Custom…`)
- Test: `tests/component/repeat-dialog.test.tsx`, `tests/component/event-card.test.tsx`

**Interfaces:**
- Produces:
  ```ts
  export function RepeatDialog(props: { open: boolean; start: LocalDate; rule: RepeatRule | null;
    weekStart: Weekday; onDone: (rule: RepeatRule) => void; onCancel: () => void }): JSX.Element;
  ```
  A picked end date is put into the rule as `{ kind: "until", until: <LocalDate> }`.

- [ ] **Step 1: Write the failing tests**
  - `"opens with the current rule"`:
    - for an every-2-weeks Mon/Wed series: 2, `weeks`, M and W pressed, Never;
    - with no rule: 1, `week`, the start's weekday pressed.
  - `"Done returns the rule"`:
    - monthly on the last Tuesday, after 5 occurrences, gives `{ freq: "monthly", interval: 1,
      on: { kind: "weekday", nth: -1, day: "TU" }, end: { kind: "count", count: 5 } }`;
    - Ends On 2027-01-31 gives `end: { kind: "until", until: "2027-01-31" }`.
  - `"invalid input disables Done and says why"` (Review Focus 5): no day picked, interval 0 or blank,
    count 0, and an end before the start each show their exact message from Global Constraints.
  - `"Cancel and Escape change nothing"`; `"the unit label is plural above 1"`; focus starts on the
    `Repeat every` number.
  - Card: `"Custom… then Done selects the new rule's describeRule text and the close saves it"`, and
    `"Custom… then Cancel keeps the previous choice"`.
- [ ] **Step 2: Run** both files. Expect: FAIL.
- [ ] **Step 3: Implement.** `Repeat on` shows only for weeks, and the monthly select only for months. The
  `On` date input and the `After` number are enabled only while their radio is chosen.
- [ ] **Step 4: Run.** Expect: PASS. Then `pnpm check`.
- [ ] **Step 5: Commit** `feat(editor): Custom… repeat dialog`

### Task 7: End to end, docs, verification

**Files:**
- Create: `tests/e2e/repeat-editor.spec.ts` (use `tests/e2e/helpers/calendar.ts`; seeds via `newYorkTime`)
- Modify: `docs/TESTING.md`, `docs/DATA_MODEL.md` (a series can be stopped; one-offs gain rules in place)

- [ ] **Step 1: Write the E2E tests** (desktop-chromium; the card flow also on mobile-chromium):
  - `"Make an event repeat weekly from the card; next week has it"`: a one-off tomorrow, `Weekly on …`,
    close, toast `Event now repeats`, reload next week: it is there.
  - `"Custom every 2 weeks on Mon and Wed: the week after next has both, next week has none"`.
  - `"Does not repeat on a middle occurrence: earlier days stay, later days are gone, the chosen stays"`.
  - `"Change a series to daily with All events: every day this week has it"`.
- [ ] **Step 2: Run** `pnpm test:e2e`. Expect: the new tests and every existing test pass.
- [ ] **Step 3: Run the full verification:** `pnpm format`, `pnpm check`, `pnpm test:integration`,
  `pnpm test:e2e`, `pnpm build`. Expect: all pass.
- [ ] **Step 4: Commit** `test(e2e): the repeat editor; docs`

---

**Plan's calls (for the developer to check):**
- A new event can be created repeating, from the same select. The spec names one-offs; a new event is
  one.
- `Monthly on the last …` appears when the date is in the month's last 7 days. It is offered as well as
  "fourth" when both are true, and instead of a non-existent fifth.
- A rule that matches no preset shows its own text as the selected option.
- The 3d-1 carry-overs are Task 1: the else-chain slip is fixed and the spec amended. The 2:30am split on the
  spring-forward day stays a known limit with a `shortcut:` comment: a start stored as an instant can't hold a
  skipped wall time, so fixing it needs a model change, not a planner tweak.
