# Stage 6b: Ask Orbit, smarter areas and routine suggestions — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Events find their own areas (one or two) from the user's corrections, People and a local embedding model, asking on Today when unsure; Ask Orbit answers five kinds of question with one-tap previews, understanding free text through any OpenAI-compatible AI when the user allows it; "Orbit noticed" offers to update usual meal times; 6a's leftovers are closed.

**Architecture:** A new `area-guess` module: a pure domain (`guessAreas`, cosine, thresholds) and an application layer with two ports (`TextEmbedder`, `AreaExampleRepository`) used by event creation, edits, Google sync and a one-time backfill. A new `assistant` module: a pure domain (question rules, five planners returning answers and action previews) and an application layer with a `LanguageModel` port whose only job is text → `AssistantRequest`. Insights' spans gain an "also" area. All adapters (in-process embedder, OpenAI-compatible chat, Supabase repos) are wired in `data.ts` / actions as before.

**Tech Stack:** Next.js 16 App Router, React 19 (Suspense streaming), Supabase Postgres + RLS, Zod, Vitest, Playwright; a MiniLM-class sentence-embedding model run in Node (package chosen in Task 1); plain `fetch` to an OpenAI-compatible `/chat/completions`.

**Spec:** `docs/superpowers/specs/2026-12-10-stage-6b-ask-orbit-design.md` (binding; §4 is the contract). Parent: `docs/superpowers/specs/2026-12-04-orbit-v1-design.md`. Previous stage: `docs/superpowers/specs/2026-12-10-stage-6a-areas-me-design.md`. Visual spec: `docs/design/prototype.html` (Ask Orbit `#ask` sheet around lines 621–630 and 1431–1560: `answer`, `replies`, `renderPlanner`, `ideasFor`, `MOODS`, `.thread`, `.planner`, `.acts`, `.result`; Settings privacy row line 1369).

## Global Constraints

- Project rules win: `CLAUDE.md`, `.claude/rules/architecture.md` (domain pure: no clock, no I/O, no `Date.now()`; components never import infrastructure; Zod at every boundary; adapters wired only in `data.ts` / `*-action.ts` / `actions.ts` / `route.ts`), `.claude/rules/privacy-security.md`, `.claude/rules/time.md` (profile zone, half-open ranges, DST tests, fixed clock).
- Never run `pnpm db:reset`. Apply migrations with `pnpm exec supabase migration up`, then `pnpm db:types`. Run `pnpm check`, `pnpm test:integration` and `pnpm test:e2e` one at a time, never in parallel. Don't touch the dev server on port 3000.
- No AI attribution in commit messages (no Co-Authored-By, no "Generated with").
- **No code names an area, an activity or a person.** `KEYWORD_KINDS` stays only as the "no examples yet" starting point.
- **Never log or send to telemetry:** event titles, questions, AI replies, area names, people's names, example titles. Log ids, intent kinds, counts, latency and error codes only.
- **What may go to the AI:** the question text, local date, weekday, wall time, time zone, and the user's area names. Nothing else: no titles, notes, attendees, emails, people's names, tasks or calendar. Tests assert the request body.
- **Sorting is always local:** titles go only to the `TextEmbedder` adapter, which runs inside Orbit (or, if Task 1 rules so, Supabase's built-in model). Never to the AI provider.
- An event has a primary area (`life_area_id`) and at most one "also" area (`also_life_area_id`, never equal to the primary, same owner). `area_guess` is `'confident' | 'unsure' | 'none'`, null when the user set the area.
- Guess order (spec §4): 1 exact example → 2 calendar default (primary, can't be replaced) → 3 People (whole-word name → that person's area, primary if none yet else "also") → 4 meaning (cosine vs examples and area names; best area; a second different area within the margin becomes "also") → 5 `KEYWORD_KINDS` only when the user has no examples.
- Thresholds live in one exported config object `GUESS_CONFIG = { confident: 0.6, unsure: 0.4, alsoMargin: 0.05 }` (Task 1 may retune with evidence; the ledger records it).
- Examples are written **only** by the user's actions (hand-set areas, "Which area?" answers including ✕ = no area). Newest answer for a normalized title wins (6a's `normalizeTitle`).
- Two-area counting: Areas pages (hours, average, Coming up, status, habits' matching) count a span fully under each area; Me (bars, trends, heatmap, pattern hours) counts half under each.
- AI config (server-only): `AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL`, `AI_PROVIDER_NAME`, `AI_NO_TRAINING` (`"true"` or unset). AI is available only when the first three are set. Timeout 6 s. Daily cap 50 calls per user (counted from the suggestion log's `ask` rows with `outcome: "ai"`). Any failure → rules path, silently.
- The AI never decides: it returns `AssistantRequest | null`; planners decide; every change is a preview applied by a tap, with Undo, through the existing editor actions.
- Copy, verbatim:
  - Today section "Which area?"; row buttons "<area>?" (best guess), "Other", ✕ labelled "Leave <title> unsorted"; toast after an answer "Sorted: <title> → <area>" (and " and <area2>" when two).
  - Event sheet, unsure: "Orbit isn't sure. <area>?" with the same buttons. Area field label "Also counts for" for the second area, option "Nothing else".
  - Ask Orbit sheet title "Ask Orbit"; input placeholder "Ask about your time"; submit "Ask"; unknown: "I can't answer that yet. Try one of these:".
  - Chips: "What should I do with my free time?", "Plan my day", "How is my week going?", "Can I go to <next social-looking event's title>?" only when such an event exists in the next 7 days (else omitted), "Could I start something new?".
  - Free-time picker groups "Time", "How you feel"; moods "Anything", "Focused", "Low energy", "Social"; action per idea "Add"; heading for misfits "Doesn't fit".
  - `plan_day`: "Add all", per task "Add"; misfits "Doesn't fit today".
  - `week_recap` action "Open Me". `should_i` actions "Go from <start> to <end>", "Skip it"; `fit_new` actions "Try 3 <weekday>s at <time>", "Make it a habit".
  - Settings → Data and privacy row "Use AI for Ask Orbit"; on: "To understand your question, Orbit sends it to <AI_PROVIDER_NAME> with today's date and your area names. Nothing else from your calendar is sent." + " It isn't used to train models." only when `AI_NO_TRAINING` is `"true"`; off: "Ask Orbit still answers the questions it knows, without AI."; not configured: "AI isn't set up." with the switch disabled.
  - Routine: "You eat <meal> around <time>. Make that your usual?" with "Make it usual" / "Not now"; Settings → Routine subheading "Orbit noticed".
  - Never-seen person: "No <name> in <N> days." status/tile wording as 6a's never-happened habit.
- Day/time text via existing helpers (`dayLabel`, `whenText`, `formatClock` in `src/components/tasks/format.ts`) in the profile zone.

## Review Focus

1. **A title that is a person's name and also an example** ("Sam" sorted into Friends once, then "Gym with Sam"): exact example wins only on an exact normalized title; "Gym with Sam" gets Gym (meaning) plus Friends (People) as "also", never Friends twice. Pinned in Task 3.
2. **An archived area that has examples**: its examples never match and never appear as a guess or "also"; the next best area wins. Pinned in Task 3.
3. **A Google event whose area the user answered, then edited upstream** (title unchanged): the re-import keeps updating it (answer isn't an edit) and the example puts the user's areas back. Pinned in Tasks 2 and 4.
4. **The AI returns something odd** (prose, valid JSON of the wrong shape, an intent with a past date, a 7-second wait): the user gets the rules answer, nothing is logged but an error code. Pinned in Task 12.
5. **"Plan my day" late at night or on a full day**: no slot before now, nothing over bedtime, misfits listed, no partial overlap with existing events or meals. Pinned in Task 11.

---

### Task 1: The embedder, and where it runs

**Files:**
- Create: `src/modules/area-guess/application/ports.ts` (`TextEmbedder`), `src/infrastructure/ai/local-embedder.ts`, `docs/decisions/2026-12-embedder.md`
- Modify: `package.json`, `next.config.ts` (only if the package needs `serverExternalPackages`)
- Test: `tests/integration/local-embedder.test.ts`

**Interfaces:**
- Produces: `interface TextEmbedder { embed(texts: readonly string[]): Promise<number[][]> }` (unit-length vectors, same length for every text, order preserved; empty input → `[]`). `createLocalEmbedder(): TextEmbedder` (lazy-loads the model once per process; a load failure rejects every call with `DomainError("unavailable", …)`).

- [ ] **Step 1: Spike** (throwaway script in `learn/`, not committed): load two candidate packages/models (e.g. `@huggingface/transformers` with a quantized `all-MiniLM-L6-v2`; one alternative), measure cold load time and the size `next build` adds to the server output (`.next/standalone` or the traced function size), and that `"deadlift session"` is closer to `"Gym"` than to `"School"`. Write the numbers and the choice to `docs/decisions/2026-12-embedder.md`. Pass bar: under Vercel's function size limit and ≤ about 2 s cold load. If no candidate passes, record that and implement the adapter against Supabase's built-in `gte-small` through an Edge Function instead (same `TextEmbedder` interface).
- [ ] **Step 2: Failing integration test** `local-embedder.test.ts`: returns one vector per text, equal lengths, unit norm (±1e-3); `cos("deadlift session","Gym") > cos("deadlift session","School")`; `cos("problem set 6","School") > cos("problem set 6","Friends")`; empty input → `[]`. Skips (with a reason) when the model can't load in CI.
- [ ] **Step 3: Implement** the port and adapter; model files are packaged with the app (no network at request time); logs only `ai.embedder_unavailable` with an error code.
- [ ] **Step 4: Run** the test file, then `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(area-guess): a local embedder and the decision where it runs`.

### Task 2: Tables and columns

**Files:**
- Create: `supabase/migrations/20261215000000_ask_orbit.sql`
- Modify: `src/infrastructure/db/database.types.ts` (regenerated), `src/infrastructure/db/mappers.ts`, `src/modules/events/domain/stored-event.ts`
- Test: `tests/integration/ask-orbit-rls.test.ts`

**Interfaces:**
- Produces:
  - `area_examples (owner_id, title text 1–300, life_area_id uuid null, also_life_area_id uuid null, vector real[] not null, created_at, updated_at, primary key (owner_id, title), fk (owner_id, life_area_id) and (owner_id, also_life_area_id) → life_areas (owner_id, id), check also ≠ primary)`, RLS and grants as `20261214000000_areas_me.sql`.
  - `events.also_life_area_id uuid null` (fk (owner_id, also_life_area_id) → life_areas, check ≠ life_area_id) and `events.area_guess text null check in ('confident','unsure','none')`.
  - `events_set_updated_at()` replaced: a change to only `life_area_id`, `also_life_area_id`, `area_guess`, `area_set_by_user` and `updated_at` keeps the old `updated_at` **whether or not the user set it** (so an area answer isn't an edit).
  - `suggestion_log.kind` check adds `'routine'` and `'ask'`; its `outcome` check adds `'ai'` and `'rules'` if outcome is constrained.
  - `StoredEvent` gains `alsoLifeAreaId: LifeAreaId | null` and `areaGuess: "confident" | "unsure" | "none" | null`; mappers read and write both.
- [ ] **Step 1: Failing test:** two-user RLS on `area_examples` (select none, update/delete 0, insert with A's owner fails); an example pointing at B's area fails; an event's also area = its primary fails; an event's also area of B fails; setting only an imported event's areas with `area_set_by_user = true` leaves `updated_at` unchanged (Review Focus 3); changing its title still bumps it; `routine` and `ask` log rows insert; deleting user A removes A's examples.
- [ ] **Step 2: Run** `pnpm test:integration tests/integration/ask-orbit-rls.test.ts`. Expected: FAIL.
- [ ] **Step 3: Write the migration** (rollback in the header), `pnpm exec supabase migration up`, `pnpm db:types`, update the mapper and type.
- [ ] **Step 4: Run** the test, `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(db): area examples, an also area and guess state on events`.

### Task 3: Guessing (pure)

**Files:**
- Create: `src/modules/area-guess/domain/guess.ts`, `src/modules/area-guess/domain/index.ts`
- Test: `tests/unit/domain/area-guess.test.ts`

**Interfaces:**
- Consumes: `normalizeTitle` (insights/domain/track.ts), `nameMatches` (insights/domain/people.ts), `KEYWORD_KINDS` (integrations/domain/areas.ts), `LifeArea`, `Person`.
- Produces:
  - `GUESS_CONFIG` (see Global Constraints).
  - `type AreaExample = { title: string; lifeAreaId: LifeAreaId | null; alsoLifeAreaId: LifeAreaId | null; vector: readonly number[] }`
  - `type AreaGuess = { lifeAreaId: LifeAreaId | null; alsoLifeAreaId: LifeAreaId | null; guess: "confident" | "unsure" | "none" }`
  - `cosine(a: readonly number[], b: readonly number[]): number`
  - `guessAreas(input: { title: string; titleVector: readonly number[] | null; defaultLifeAreaId: LifeAreaId | null; areas: readonly LifeArea[]; areaVectors: ReadonlyMap<LifeAreaId, readonly number[]>; examples: readonly AreaExample[]; people: readonly Person[] }): AreaGuess` — `titleVector`/`areaVectors` empty or null means the embedder is unavailable (skip step 4).
- [ ] **Step 1: Failing tests** with hand-set 3-dimensional vectors: exact example wins over a calendar default and over meaning; default stays primary and meaning only adds "also"; People adds the person's area as primary when nothing else, as "also" otherwise, never duplicating the primary (Review Focus 1); meaning ≥ 0.6 → confident, 0.4–0.6 → unsure (primary = best), < 0.4 → none; a second area within 0.05 of the best and ≥ the unsure bar → "also"; archived areas and examples pointing at them never match (Review Focus 2); examples with `lifeAreaId: null` (answered ✕) on an exact title → `{ null, null, "confident" }`; keyword list used only when `examples` is empty; embedder unavailable → steps 1–3 and 5 still work.
- [ ] **Step 2: Run** `pnpm test tests/unit/domain/area-guess.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement**; meaning compares the title vector with each example's vector (an example votes for its areas with its similarity) and with each active area's name vector; an area's score is its best vote.
- [ ] **Step 4: Run**, then `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(area-guess): guess an event's areas from examples, people and meaning`.

### Task 4: Guessing where events are made, synced and answered

**Files:**
- Create: `src/modules/area-guess/application/use-cases.ts`, `src/modules/area-guess/application/index.ts`, `src/infrastructure/db/area-example-repository.ts`
- Modify: `src/modules/area-guess/application/ports.ts` (`AreaExampleRepository`), `src/modules/events/application/edit-events.ts` and `ports.ts`, `src/modules/integrations/application/connect.ts`, `sync.ts`, `ports.ts` (`setAreas` takes also and guess), `src/infrastructure/db/event-repository.ts`, `src/app/(app)/data.ts` (deps), `src/app/(app)/event-action.ts`, `src/app/(app)/sync-action.ts` and `src/app/api/cron/sync/route.ts` (run `backfillGuesses` after each user's sync)
- Test: `tests/unit/application/area-guess.test.ts`, `tests/integration/area-example-repository.test.ts`

**Interfaces:**
- Consumes: `TextEmbedder` (Task 1), `guessAreas` (Task 3).
- Produces:
  - `AreaExampleRepository { list(userId): Promise<AreaExample[]>; upsert(userId, example: AreaExample): Promise<void>; listAll(userId): Promise<Omit<AreaExample,"vector">[]> }`
  - `guessForTitles(actor, items: readonly { id: EventId; title: string; defaultLifeAreaId: LifeAreaId | null }[], deps): Promise<Map<EventId, AreaGuess>>` — embeds all titles and area names in one `embed` call; embedder failure → guesses without meaning, logs `area_guess.embedder_unavailable` once.
  - `answerArea(actor, input: { eventId; lifeAreaId: LifeAreaId | null; alsoLifeAreaId: LifeAreaId | null }, deps, now): Promise<{ updated: number }>` — ownership-checked; sets the event's areas with `area_set_by_user = true, area_guess = null`; upserts the example (title normalized, vector from the embedder, or an empty vector when unavailable); re-guesses the user's other events with the same normalized title whose area isn't user-set.
  - `backfillGuesses(actor, deps, now): Promise<{ guessed: number }>` — events with `area_guess is null and area_set_by_user = false`, in batches of 100; idempotent.
  - `answerAreaAction(input)` in `event-action.ts`.
- [ ] **Step 1: Failing unit tests** (fakes): a created event and an edited title get a guess; an unchanged title doesn't re-embed; Google sync guesses only events without a stored guess (one `embed` call per batch); `answerArea` writes the example, clears the guess state, re-guesses same-title unsorted events and leaves user-set ones; foreign event → `not_found`; also = primary → `validation_failed`; embedder down → guesses still returned without meaning; backfill twice guesses each event once. Integration: repo upsert keeps the newest answer per title; two users' examples are separate.
- [ ] **Step 2: Run** both files. Expected: FAIL.
- [ ] **Step 3: Implement**; `resolveAreaId` stays for synced Canvas items only.
- [ ] **Step 4: Run**, `pnpm check`, `pnpm test:integration tests/integration/area-example-repository.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(area-guess): guess on create, edit and sync, learn from answers, backfill`.

### Task 5: Two areas in the editor and the event sheet

**Files:**
- Modify: `src/components/editor/event-form.tsx`, `src/components/editor/editor-provider.tsx` (`EventPatch` carries `alsoLifeAreaId`; area changes go through `answerAreaAction`), the event sheet / selected-event panel components that show an event's area
- Test: `tests/component/event-areas.test.tsx`

**Interfaces:**
- Consumes: `answerAreaAction` (Task 4).
- Produces: an "Also counts for" select (options: active areas except the primary, plus "Nothing else"); an unsure banner "Orbit isn't sure. <area>?" with "<area>?", "Other" and ✕.
- [ ] **Step 1: Failing tests:** the also select excludes the primary and archived areas; choosing it calls `answerAreaAction` with both ids; changing the primary to the current also clears the also; an unsure event shows the banner and "<area>?" calls `answerAreaAction` with the guess; ✕ sends `{ lifeAreaId: null, alsoLifeAreaId: null }`; a confident or user-set event shows no banner; axe clean.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** in the editor's existing field style.
- [ ] **Step 4: Run**, `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(editor): an also area and the unsure question on an event`.

### Task 6: Counting two-area events

**Files:**
- Modify: `src/modules/insights/domain/time.ts` (`Span.alsoLifeAreaId`; `minutesByArea`, `weeklyMinutes`, `bucketMinutes` take `{ share: "full" | "half" }`), `summaries.ts` (Areas → full, Me → half), `src/modules/events/domain/calendar.ts` or the calendar item type (carry `alsoLifeAreaId`)
- Test: `tests/unit/domain/insights-time.test.ts`, `tests/unit/domain/insights-summaries.test.ts` (extend)

**Interfaces:**
- Produces: `Span` gains `alsoLifeAreaId: LifeAreaId | null`; the three functions gain a trailing `share` option (default `"full"`, so existing callers keep their meaning).
- [ ] **Step 1: Failing tests:** a 60-minute Gym + Friends span gives 60 to each under `"full"` and 30 to each under `"half"`; merging overlaps still works per area; a one-area span is unchanged under both; `areaDetail` for Friends shows the hour; `meSummary` bars give each 30m and the week's total equals the real 60m.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run**, `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(insights): two-area events count fully on Areas and half in Me`.

### Task 7: "Which area?" on Today, streaming and loading placeholders

**Files:**
- Create: `src/components/calendar/which-area.tsx`, `src/app/(app)/loading.tsx`, `src/app/(app)/week/loading.tsx`, `src/app/(app)/areas/loading.tsx`, `src/app/(app)/me/loading.tsx`, `src/app/(app)/inbox/loading.tsx`
- Modify: `src/app/(app)/page.tsx` (Slipping and "Which area?" stream in `<Suspense>` after the timeline), `src/app/(app)/data.ts` (`loadUnsure(): Promise<UnsureRow[]>`), `src/components/calendar/today-view.tsx`
- Test: `tests/component/which-area.test.tsx`

**Interfaces:**
- Consumes: `answerAreaAction` (Task 4).
- Produces: `type UnsureRow = { eventId: EventId; title: string; guessAreaId: LifeAreaId | null }`; `loadUnsure()` returns events with `area_guess = 'unsure'` starting in the past 7 or next 7 days, newest first, at most 3.
- [ ] **Step 1: Failing tests:** rows render newest first, at most 3; "<area>?" calls `answerAreaAction` with the guess and shows the toast "Sorted: <title> → <area>"; "Other" opens the area picker; ✕ sends no area; the row hides at once and stays hidden; no rows → no heading. Placeholders: each `loading.tsx` renders a skeleton with `aria-busy="true"` and no text from user data.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** in Slipping's quiet row style; the Suspense fallbacks are quiet skeleton rows.
- [ ] **Step 4: Run**, `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(today): Which area? questions, streamed side sections and loading placeholders`.

### Task 8: Reading a question (pure)

**Files:**
- Create: `src/modules/assistant/domain/request.ts`, `src/modules/assistant/domain/read-question.ts`, `src/modules/assistant/domain/index.ts`
- Test: `tests/unit/domain/assistant-read.test.ts`

**Interfaces:**
- Consumes: the add bar's date/time phrase parsing in `src/modules/tasks/domain/add-text.ts` (export the helpers it needs; don't duplicate them).
- Produces:
  - `AssistantRequestSchema` (Zod): `{ intent: "free_time" | "should_i" | "fit_new" | "plan_day" | "week_recap"; when: { day: LocalDate | null; minute: number | null } | null; mood: "any" | "focus" | "low" | "social" | null; activity: string | null; timesPerWeek: number | null; minutes: number | null; eventRef: string | null }`; `type AssistantRequest`.
  - `readQuestion(text: string, input: { today: LocalDate; nowMinute: number; zone: TimeZoneId }): AssistantRequest | null` — the rules path.
- [ ] **Step 1: Failing tests** with a fixed today: "what should I do with my free time" → free_time, mood any; "I'm tired, what should I do tonight" → mood low, when today from 1080; "plan my day" / "plan tomorrow" → plan_day with the day; "how is my week going" → week_recap; "can I go to the party saturday" → should_i, eventRef "the party", day Saturday; "should I skip gym" → should_i, eventRef "gym"; "could I start bouldering twice a week" → fit_new, activity "bouldering", timesPerWeek 2; "what's the capital of France" → null; schema rejects an unknown intent and a past `when.day` is allowed only for week_recap.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** with pattern tables per intent and mood (as the prototype's `replies` and `moodOf`), no names of areas or activities in code.
- [ ] **Step 4: Run**, `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(assistant): read a question into a request without AI`.

### Task 9: Planners: free time and week recap

**Files:**
- Create: `src/modules/assistant/domain/answer.ts`, `src/modules/assistant/domain/free-time.ts`, `src/modules/assistant/domain/week-recap.ts`
- Test: `tests/unit/domain/assistant-free-time.test.ts`

**Interfaces:**
- Consumes: `findFreeSlot` / `findSlotOnDay` (planning), Slipping rows and `meSummary` (insights), open tasks, Inbox items, basics.
- Produces:
  - `type AssistantAction = { label: string; kind: "add_event"; event: { title; start: Instant; end: Instant; lifeAreaId: LifeAreaId | null } } | { label; kind: "add_events"; events: … [] } | { label; kind: "edit_event"; eventId: EventId; start: Instant; end: Instant } | { label; kind: "cancel_event"; eventId: EventId } | { label; kind: "add_task"; title: string; lifeAreaId: LifeAreaId | null } | { label; kind: "create_habit"; title; lifeAreaId; timesPerWeek } | { label; kind: "open"; href: "/me" }`
  - `type AssistantAnswer = { lines: string[]; actions: AssistantAction[]; misfits: { title: string; why: string }[]; picker: { slot: { start: Instant; end: Instant } | null; mood: Mood } | null }`
  - `type AssistantContext` — the user's free/busy for the next 7 days, open tasks, Inbox, Slipping rows, people, habits, areas, routine, `now`, `zone`, `timeFormat`.
  - `freeTime(request, ctx): AssistantAnswer`, `weekRecap(ctx): AssistantAnswer`.
- [ ] **Step 1: Failing tests:** free_time picks the next free slot by default (or the asked one), offers exactly 3 ideas that fit its length, each with a `why` line from data (a Slipping habit "Gym: 9 days since"; a task "Due Friday"); mood low favours short, non-academic-weight items and social favours people and Slipping people; items too long for the slot go to misfits with "Needs 90m, you have 45m"; no free slot today → the next day's; nothing at all → lines say so and no actions; week_recap returns Me's lead, up to 3 facts and "Open Me".
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** (idea scoring left to you; document it in a comment).
- [ ] **Step 4: Run**, `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(assistant): free-time ideas and a week recap from your data`.

### Task 10: Planners: should I, and could I fit something new

**Files:**
- Create: `src/modules/assistant/domain/should-i.ts`, `src/modules/assistant/domain/fit-new.ts`, `src/modules/assistant/domain/event-ref.ts`
- Test: `tests/unit/domain/assistant-decide.test.ts`

**Interfaces:**
- Produces:
  - `matchEvent(ref: string, candidates: readonly { id: EventId; title: string; start: Instant }[], vectors?: { ref: number[]; titles: ReadonlyMap<EventId, number[]> }): EventId | null` — word overlap first, then cosine ≥ `GUESS_CONFIG.unsure`.
  - `shouldI(request, ctx, eventId: EventId | null): AssistantAnswer` — verdict line first ("You can.", "You can, if you go late and leave early.", "I'd skip it."), then reasons from: the next commitment's start and bedtime (sleep under 7h → limit), a due item within 24 h, travel/walk minutes, meals it moves, people or habits slipping; actions "Go from <start> to <end>" (`edit_event` bounded to keep 7h of sleep, or `add_event`) and "Skip it" (`cancel_event` only for an Orbit event, plus `add_task` "Follow up: <title>").
  - `fitNew(request, ctx): AssistantAnswer` — counts, over the last 6 full weeks, how often each weekday's evening/afternoon windows had ≥ the needed minutes free; suggests the best weekday and time; actions "Try 3 <weekday>s at <time>" (`add_events`) and "Make it a habit" (`create_habit` with the best-matching area by `guessAreas` input from the caller).
- [ ] **Step 1: Failing tests:** "the party" matches "Jordan's party" and not "Party planning meeting" next month; no match → answer asks which event with no actions; party ending at 1am before a 9am presentation → "go late and leave early" with an end that keeps 7h before 8am wake; a due assignment tomorrow 9am is a reason; an imported event's "Skip it" has no `cancel_event`; fit_new for "twice a week, 90m" picks the weekday free in the most of 6 weeks and proposes 3 dates from next week.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run**, `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(assistant): should I go, and could I fit something new`.

### Task 11: Planner: plan my day

**Files:**
- Create: `src/modules/assistant/domain/plan-day.ts`
- Test: `tests/unit/domain/assistant-plan-day.test.ts`

**Interfaces:**
- Consumes: `assignSlots` (planning), basics for the day.
- Produces: `planDay(request, ctx): AssistantAnswer` — unscheduled open tasks (Inbox and due within 7 days), earliest due first then oldest, each with its estimate (default 30m), placed by `assignSlots` around events, meals and walks, never before now and never past `slotEndMinute(routine)`; one `add_event` per placed task (title = task title, area = task area) plus "Add all" (`add_events`); misfits "Doesn't fit today" with why.
- [ ] **Step 1: Failing tests** (Review Focus 5): at 11pm nothing is placed and the line says so; a full day lists every task as a misfit; blocks never overlap events or meals; tomorrow's plan starts at the routine's `up`; tasks due today come first.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run**, `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(assistant): plan a day's open tasks into its free time`.

### Task 12: The AI connection and the switch

**Files:**
- Create: `src/modules/assistant/application/ports.ts` (`LanguageModel`), `src/infrastructure/ai/openai-compatible.ts`
- Modify: `src/infrastructure/config/env-schema.ts`, `.env.example`, `src/modules/profile/domain/user-profile.ts` (`askOrbitAi: z.boolean().default(false)` in preferences), the profile update use case, `src/components/settings/privacy-panel.tsx`, `src/app/(app)/settings/actions.ts`, `docs/SETUP.md` or the existing setup doc
- Test: `tests/unit/infrastructure/openai-compatible.test.ts`, `tests/component/privacy-panel.test.tsx`

**Interfaces:**
- Produces:
  - `interface LanguageModel { parseRequest(question: string, context: { today: LocalDate; weekday: string; time: string; zone: TimeZoneId; areaNames: readonly string[] }): Promise<AssistantRequest | null> }`
  - `createOpenAICompatibleModel(config: { baseUrl: string; apiKey: string; model: string; timeoutMs: number }, fetchImpl?: typeof fetch): LanguageModel` — POST `${baseUrl}/chat/completions` with a system prompt describing `AssistantRequestSchema`, `response_format: { type: "json_object" }`, temperature 0; parse with `AssistantRequestSchema`; any HTTP error, timeout, non-JSON or schema failure → `null` and a logged code (`ai.http_<status>`, `ai.timeout`, `ai.invalid_reply`).
  - `aiConfig(env): { baseUrl; apiKey; model; providerName; noTraining } | null`.
- [ ] **Step 1: Failing tests:** valid reply → request; prose reply, wrong-shape JSON, 500, and a 7 s response (fake timers) → `null` (Review Focus 4); the request body's messages contain the question, date, weekday, time, zone and area names and nothing else (assert no title from a seeded calendar appears); the API key is only in the `Authorization` header; env with only two of the three settings → `aiConfig` null. Privacy panel: the three states' copy verbatim, the training sentence only with `AI_NO_TRAINING`, switch disabled when not configured, toggling calls the action.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement**; env names in `.env.example` empty with a commented Gemini example base URL `https://generativelanguage.googleapis.com/v1beta/openai/`; the setup doc says to turn billing on for Gemini before setting `AI_NO_TRAINING=true`.
- [ ] **Step 4: Run**, `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(assistant): an OpenAI-compatible AI connection behind the user's switch`.

### Task 13: Ask Orbit: the use case and the sheet

**Files:**
- Create: `src/modules/assistant/application/ask.ts`, `src/modules/assistant/application/index.ts`, `src/app/(app)/ask-action.ts`, `src/components/ask/ask-sheet.tsx`, `src/components/ask/free-time-picker.tsx`, `src/components/ask/answer-view.tsx`
- Modify: `src/components/layout/top-bar.tsx` (button opens the sheet), `src/components/layout/add-bar.tsx` (questions open the sheet with the text), `src/app/(app)/data.ts` (`loadAssistantContext`), `src/modules/basics/application/ports.ts` (`ask` kind)
- Test: `tests/unit/application/ask.test.ts`, `tests/component/ask-sheet.test.tsx`

**Interfaces:**
- Consumes: Tasks 8–12; `TextEmbedder` for `matchEvent`'s fallback; editor actions (`addEvent`, the edit and delete actions), `addTaskAction` (`task-action.ts`), `createHabitAction` (`areas/actions.ts`).
- Produces:
  - `ask(actor, input: { question: string; picker?: { slotStart: Instant | null; mood: Mood } }, deps, now): Promise<AssistantAnswer>` — rules first; if the rules return null **and** AI is configured **and** the user's `askOrbitAi` is on **and** under the daily cap, ask the `LanguageModel`; then run the planner; logs `ask` with `{ outcome: "ai" | "rules" }` and no text.
  - `askAction(input)`; `loadAssistantContext()`.
- [ ] **Step 1: Failing tests:** unit — rules hit skips the AI; rules miss + switch off → unknown answer, AI not called; rules miss + switch on → AI called once with only allowed context; 51st call in a day → AI not called; AI null → unknown answer; each intent routes to its planner. Component — chips render (party chip only with a matching event); asking shows the question and the answer lines; an action button applies through the editor and is replaced by its result line with Undo in the toast; the picker's slot and mood re-ask; the add bar's "?" text opens the sheet with that question; Escape closes; axe clean.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** in the prototype's `#ask` look with the app's tokens; mobile is a bottom sheet.
- [ ] **Step 4: Run**, `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ask): Ask Orbit answers with one-tap plans`.

### Task 14: Routine suggestions

**Files:**
- Create: `src/modules/basics/domain/routine-suggest.ts`
- Modify: `src/modules/basics/application/routine.ts` (`routineSuggestions`, `answerRoutineSuggestion`), `src/app/(app)/settings/routine-action.ts`, `src/components/settings/routine-form.tsx` ("Orbit noticed"), `src/modules/notices/domain/notices.ts` (a `routine` notice once), `src/app/(app)/data.ts`
- Test: `tests/unit/domain/routine-suggest.test.ts`, `tests/component/routine-form.test.tsx` (extend)

**Interfaces:**
- Produces: `suggestRoutine(input: { routine: Routine; overrides: readonly BasicOverride[]; hidden: ReadonlySet<string>; today: LocalDate }): { id: string; meal: MealName; minute: number }[]` — per meal, the user's last 6 days that have that meal (skips don't count); when ≥ 4 are moves within 30 minutes of each other and their mean (rounded to 15) is ≥ 30 minutes from the usual, suggest it. `id` = `routine:<meal>:<minute>`; "Not now" hides that id (6a's hidden-suggestions store) so a shift of 30 minutes or more makes a new id.
- [ ] **Step 1: Failing tests:** 4 of 6 lunches moved to 13:20–13:40 with usual 12:30 → lunch 13:30; 3 of 6 → none; spread over 45 minutes → none; mean 12:45 vs usual 12:30 → none; skipped days ignored; hidden id → none, a later shift to 14:15 → new id; "Make it usual" updates the routine and logs `routine` accepted; Settings shows "Orbit noticed" with the copy; Today shows the notice once.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run**, `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(basics): Orbit noticed suggests your usual meal times`.

### Task 15: 6a leftovers

**Files:**
- Modify: `src/modules/insights/domain/people.ts`, `src/modules/insights/domain/summaries.ts`, `src/modules/insights/domain/status.ts`
- Test: `tests/unit/domain/insights-people.test.ts`, `tests/unit/domain/insights-summaries.test.ts` (extend)

- [ ] **Step 1: Failing tests:** a person with no sighting and no hand-set date gives "No <name> in <N> days." (N from `createdAt` in the profile zone) in the status and "<N> days without <name>" in the tile; Coming up drops due tasks after today + 15 days.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run**, `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `fix(insights): never-seen people and the Coming up horizon`.

### Task 16: Export, end-to-end and docs

**Files:**
- Modify: `src/modules/profile/application/account-use-cases.ts` (export `area_examples` without vectors; events already carry the new fields), `tests/integration/account.test.ts`, `docs/TESTING.md`, `docs/superpowers/specs/2026-12-04-orbit-v1-design.md` (§7 amendments of the 6b spec)
- Create: `tests/e2e/ask-orbit.spec.ts`

- [ ] **Step 1: Failing tests:** integration — export has `area_examples` for the user only and no `vector`; delete account removes them. E2E (desktop and mobile; `timezoneId: "Asia/Tokyo"`, profile New York via `signInInNewYork`; AI not configured; wait on the specific action request each time):
  - Set an event's area by hand; a new event with the same title lands in that area.
  - An event seeded with `area_guess: 'unsure'` shows under "Which area?"; answering moves its hours on the area page.
  - Inbox tasks + "Plan my day" in Ask Orbit → previews, "Add all" puts them on the timeline, Undo removes them.
  - A seeded party Saturday 9pm–1am and a Monday 9am event: "Can I go to the party saturday?" answers from them with "Go from …".
  - Axe has no violations on Today with "Which area?" and on the open Ask Orbit sheet.
- [ ] **Step 2: Run** `pnpm test:e2e tests/e2e/ask-orbit.spec.ts`. Expected: FAIL, then fix what the run finds.
- [ ] **Step 3: Docs:** TESTING.md lists the new suites; the parent spec gets the 6b §7 amendments.
- [ ] **Step 4: Run** `pnpm check`, then `pnpm test:integration`, then `pnpm test:e2e`, one at a time. Expected: all PASS.
- [ ] **Step 5: Commit** `test(e2e): areas that learn, Ask Orbit and plan my day; export and docs for Stage 6b`.
