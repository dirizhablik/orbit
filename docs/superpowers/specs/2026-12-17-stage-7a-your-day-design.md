# Stage 7a: your day, sleep, and time that doesn't count

Status: written 2026-12-17; builder-checked; sleep reworked as a planned basic the same day; built and
end-to-end tested on branch stage-7a/your-day 2026-12-17; awaiting the developer's approval to merge.

## Why

Orbit is shaped around one person's week. Two things bother the developer every day:

1. **The day is hardcoded.** Orbit suggests times only between 9:00 and 22:00, "Could I fit something
   new?" only looks after 13:00, meal windows are fixed clock ranges, and the Today timeline starts at
   08:00. A night-shift worker, an early riser or a parent gets wrong suggestions. Orbit already stores
   each user's wake, bed, meal and "no heavy work after" times (Settings → Routine) and mostly ignores
   them.
2. **Everything counts.** A recurring "Sleep" event counts as time spent: it inflates the developer's
   area hours (a "usual week" of 129h), the Me heatmap and bars, the week recap, and would make
   "N nights ran past your bedtime" fire every night. People also keep commutes, reminders and
   "just to see it" blocks on their calendars, and different people want different ones counted.

The fix separates two ideas that are mixed today:

- **Takes up time**: Orbit won't suggest anything then.
- **Counts toward your day**: it adds to planned time, heavy days, Me's totals, the heatmap, patterns and
  the week recap.

Sleep takes up time but doesn't count. A Google event marked "free" does neither.

## Goals

1. **Your day comes from your routine.** Wake and bed times set when Orbit suggests things, where the
   timeline starts, and where sleep is. No fixed 9:00, 13:00, 22:00 or 08:00 left in the code.
2. **Sleep is a planned basic, like meals** (developer's call, 2026-12-17: "you cannot possibly maintain
   sleep every day"). Each night Orbit places sleep from the usual bed and wake times, moves it around
   what's on the calendar, says when a night will be short, and lets the user change a night. Sleep never
   counts, and Orbit never suggests anything on top of a night's sleep.
3. **Each area has a "Count toward my day" switch** (on by default). Off: its events still show and still
   take up time, but don't count.
4. **Free/busy is respected everywhere.** An event marked free (imported from Google's "Show as free" or
   set in the editor) neither takes up time nor counts, in every part of Orbit, not just some.

## Non-goals (later projects, already agreed in order)

- Any number of areas per event (project 2). This stage keeps the main + "also" model.
- An AI-first Ask Orbit (project 3).
- Defaults for people who aren't students: seeded areas, Canvas-only school, keyword lists (project 4).
- Changing how many meals there are or how long they last. Still 3 meals of 30 minutes; only their windows
  move (see Meals).
- Orbit guessing from titles that an event is sleep. (A busy event covering most of a night is used as
  that night's sleep; see §1. That's about time, not titles.)
- Tracking how long the user really slept. Orbit plans sleep from the calendar; it has no sleep data.

## Anti-goals

- **No built-in "Sleep" area or area kind.** That's one more hardcoded thing. Sleep is a basic, planned
  from the routine; a user who keeps sleep events on their calendar may put them in any area and switch
  it off.
- **Never hide data.** An area that doesn't count still shows its events everywhere and still has its own
  hours on its Area page. It is only left out of totals.
- **No data migration that rewrites events.** Only a new column with a default. Never `db:reset`; apply
  with `pnpm exec supabase migration up`.

## Approaches considered

| Approach | Trade-off | Verdict |
| --- | --- | --- |
| **A. Sleep only, from the routine** | Smallest. Fixes the developer's case, not the next person's commute or reminders. | Rejected: still tailored. |
| **B. Routine-driven day + per-area switch + free/busy everywhere** | General, and built on things Orbit already has (routine, `busy`, areas). One new column. | **Chosen** (developer agreed 2026-12-17). |
| **B1. Sleep as a fixed band from the routine** | Simple, but nights move: late events, early classes. Another rigid rule. | Rejected by the developer in favour of B2. |
| **B2. Sleep as a planned basic, like meals** | Reuses Stage 5's meal machinery (placing around events, moved, pinned, notices). A bit bigger: a third kind of basic and a nights table. | **Chosen** (developer, 2026-12-17). |
| **C. A fixed built-in Sleep area** | Easy to explain, but another hardcoded concept, and doesn't cover commutes. | Rejected: the anti-goal above. |
| (B variant) **Reuse `life_areas.weight = 0`** ("0 means track only", never read) for the switch | No migration, but mixes "how important" with "does it count", and the editor has no weight control. | Rejected; my call. Weight stays as it is (unused) for now. |

## The design

### 1. Sleep: one night at a time (domain, `basics/domain/`)

**The usual night** comes from the routine: bed `bedMinute(routine)` to `up` the next morning; its length
is the **target** (default 00:00–08:00, 8h). A night belongs to the date it starts on ("Thursday night"
starts Thursday evening, even if bed is after midnight); it spans two calendar days, so placing it needs
the items of that date and the next.

**Placing a night** (pure function, e.g. `planNight({date, zone, items, walks, routine, override, now})`):

1. **Already on the calendar?** A busy event overlapping at least half of the usual night is that
   night's sleep: Orbit places nothing and uses the event's span (this covers a Google "Sleep" event,
   by time not title; my call). Otherwise:
2. **Evening edge** `E`: the latest end of busy items (and walks home) that start before the middle of
   the usual night. **Morning edge** `M`: the earliest start of busy items (and the walk to them) that
   start at or after the middle. No item → the edge doesn't constrain.
3. Place the target length as close to the usual night as `[E, M)` allows: bed = usual bed, moved
   later than `E` if needed, and moved earlier (at most 2h before usual; my call) when the morning edge
   forces an early wake. If `M − E` is shorter than the target, sleep is `[E, M)` and the night is
   **short**.
4. A **pinned** night (the user changed it) is placed as pinned, whatever the calendar says.

The result: `{ kind: "sleep", night: date, start, end, usual: {bed, wake}, moved, short, pinned, past,
after: title | null, before: title | null }`, where `after`/`before` name what pushed it (local only;
titles never go to the AI). `moved` uses the meals' 45-minute rule. Wind-down (the existing hour) moves
with the placed bed.

**Changing a night:** the sleep block opens a card like a meal's: bed and wake time pickers and "Back to
Orbit's time"; dragging the block moves the whole night, keeping its length. Stored in a new table (my
call, rather than widening `basic_overrides`, whose key is a meal):
`sleep_overrides (owner_id, night date, bed_minute, wake_minute)`, RLS like `basic_overrides`, deleted
with the account, in the export.

**Notices** (in `notices.ts`, beside the meal ones, dismissable per day as today):

- Short night, shown that day and the evening before:
  *"Thursday night: about 5h of sleep. The party ends at 1:00 and Class starts at 8:00."*
- Early start, when bed moved 45+ minutes earlier: *"Early start Friday: aim for bed at 22:00."*

**The `late()` pattern** changes meaning: "N nights in the last 4 weeks were planned under 6h of sleep"
(6h, or the target minus 2h if the target is shorter; my call), from placed past nights.

**Where suggestions may go** (replaces `SLOT_WINDOW.startMinute`/`endMinute` and `slotEndMinute`'s
fixed 22:00): awake time, i.e. outside each night's placed sleep and its wind-down, and nothing after
`heavyAfter`. Every suggestion uses it, as every caller stops at `heavyAfter` today (my call: no new
"heavy or not" parameter; the default `heavyAfter` is 22:00, so the default routine behaves as today).

Tests must cover: the default routine; bed after midnight; a night-shift routine (up 15:00, bed 07:00)
whose sleep is mid-day; a late event pushing bed; an early class pulling bed earlier (and the 2h cap);
a short night; a calendar Sleep event taking over the night; a pinned night; DST nights (spring-forward,
fall-back) in a zone different from the server's; the last night of the month and of the year.

### 2. Who uses the day window

Every place that hardcodes the day reads the routine instead:

| Today | After |
| --- | --- |
| `free-slot.ts` `SLOT_WINDOW` 540–1320 | slots only in awake time (§1) (keep the 30-min step and 14-day reach) |
| `routine.ts` `slotEndMinute` `min(1320, …)` | no 1320 |
| `fit-new.ts` `AFTERNOON = 13*60` | awake time; no afternoon rule |
| `free-time.ts` starts at `SLOT_WINDOW.startMinute` | starts when the day's sleep ends |
| `layout.ts` `DEFAULT_START_MINUTE = 480` | timeline starts at the hour (floor) of the day's first awake minute, from that day's placed sleep: the wake hour for most people, 00:00 when the early morning is awake (night shift); earlier if an event or meal starts earlier, as today (`today-view.tsx`, `week-view.tsx`). My call. |
| `layout.ts` `HEAVY_MINUTES = 600` | heavy when counted minutes ≥ 60% of the day's awake minutes (usual night) (600 of the default 16h ≈ 60%). `OPEN_MINUTES` stays 120. |

`plan-day.ts` already starts at `routine.up`; check it ends at bed − 60 and not 22:00.

### 3. Meals

`MEAL_WINDOWS` becomes relative to the user's own meal time: from 90 minutes before to 150 minutes after
(the default lunch 12:30 gives 11:00–15:00; close to today's fixed windows). Used by `plan-basics.ts`,
`routine-suggest.ts` and `notices.ts`. A window never reaches into sleep.

### 4. "Count toward my day" on areas

- Migration: `life_areas.counts boolean not null default true`. Existing RLS covers it; add it to the
  mappers, `LifeAreaSchema`, the export, and `database.types.ts` (`pnpm db:types`).
- Area editor (the area dialog / Area page): a switch **Count toward my day**, hint:
  *"Off: its events still show and keep their time, but don't fill your day or Me."*
  Saved like the other area fields (optimistic, "Couldn't save" on failure).

### 5. What "counts" means, in one place

One domain function, e.g. `countsTowardDay(item, areasById)`:

- A **free** event (`busy = false`): doesn't count and doesn't take up time.
- A busy event with **no area**: counts.
- A busy event with areas: counts unless **every** area it has is switched off. (Main = Sleep (off) and
  also = Rest (on) → counts. My call: the safer default is to count.)
- Tasks' blocks: count, as today.

Use it in:

- `layout.ts` `dayStats` (planned minutes, heavy, open, free minutes). Already ignores free events.
- **Not in `spansOf` itself** (my call, after the builder check): its spans also feed habits kept,
  when you last saw a person, Slipping, `typicalMinutes`, `trackSuggestion` and the Area page's own
  hours, and those must keep seeing every event: a "free" dinner with Sam still means you saw Sam, and
  a switched-off area's page still shows its hours. Spans carry `busy` and the item's areas; the
  **load consumers** filter with `countsTowardDay`: Me's bars and totals, the heatmap, `meLead`, trends,
  the `late()` pattern and the week recap.
- Area pages keep showing a non-counting area's own hours (it's that area's page).
- On Me, a switched-off area (developer's choice, 2026-12-17) stays visible as one quiet line under the
  bars, outside every total: `Not counted: Sleep 56h` (several areas on one line, comma-separated;
  no line when nothing is switched off or they have no hours this week).
- **Like with like** (my call: same bug in three places): Me's bars, `meLead` and the week recap compare
  this week so far against the usual week **up to the same weekday and time**, not a whole usual week
  (the "49h so far vs 129h usual" bug). `average` in `summaries.ts` gains a cut-off; Me's tests change.

Takes-up-time stays `busy`: the slot finder, `should_i`, `plan_day`, `fit_new` and `free_time` already skip
busy events whatever their area. Orbit's own sleep is a basic, not an event, so it never counts.

### 6. Showing sleep

Today and Week show each night's sleep as a basic block, like meals: quiet (muted fill, no border),
labelled "Sleep", with "moved: after Party" or "short: about 5h" when it applies, and a clickable card
(§1). A night crossing midnight shows as two pieces, one on each day. The space before the timeline's start is
not drawn, as today. Events in a non-counting area render as today but lighter (reduced opacity), so the
user can see they don't count. Follow `docs/design/prototype.html` and the meal cards for tones.

## Left to the builder

- Function names and file splits, within the architecture rules (domain pure; presentation never imports
  infrastructure).
- Exact sleep-block style, as long as it's quieter than any event.
- How the sleep card's time pickers look, following the meal card.
- How to thread the routine into `layout.ts` callers (it's already loaded on Today and Week).
- Test layout, following existing suites; time tests per `.claude/rules/time.md`.

## How we'll know it worked

- The developer's recurring Sleep event is used as each night's sleep and, in an area switched off, no
  longer shows up in planned time, heavy days, Me or the week recap.
- A party until 1:00 the night before an 8:00 class gives a short night, moved bed, and the short-night
  notice; dragging that night's sleep sticks.
- With the routine set to up 15:00 / bed 07:00, Orbit suggests times in the early morning hours and
  nothing between 07:00 and 15:00.
- `grep` finds no `540`, `1320`, `13 * 60` or `480` day-window constants left in domain code.
- `pnpm check`, integration and e2e pass.
