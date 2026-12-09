# Stage 4b: The add bar that understands you — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The add bar reads a day, time, length and due date from what's typed, previews where it will go (a strip above the bar and a ghost block on the calendar), and Enter schedules it as a task with its block, or adds it to the Inbox.

**Architecture:** A pure word reader in the tasks domain (`readAddText`) runs in the browser for instant chips. A server action places the draft with a day-scoped slot finder over the same busy set as `getTaskList` (`planAdd`). Enter sends the text plus the previewed start to `addFromBar`, which reads the text again on the server, creates the task and its linked block (4a model), and returns one combined Undo. The add bar publishes the proposal through the editor context; Today's timeline and the Week grid draw it with the drag-ghost visuals.

**Tech Stack:** Next.js 16 App Router, React 19, Supabase Postgres + RLS, Zod, Vitest (unit, component/jsdom, integration), Playwright.

**Spec:** `docs/superpowers/specs/2026-12-09-stage-4b-add-bar-design.md` (read it; §2's tables and §4's "Settled after the builder check" are binding). Parent: `docs/superpowers/specs/2026-12-04-orbit-v1-design.md`. Prior stage: `docs/superpowers/specs/2026-12-09-stage-4a-tasks-inbox-design.md`.

## Global Constraints

- Project rules win: `CLAUDE.md`, `.claude/rules/architecture.md` (domain pure, no `Date.now()`; components never import infrastructure; Zod at boundaries), `.claude/rules/privacy-security.md` (never log or send titles/text; IDs and error codes only; RLS + app-layer ownership), `.claude/rules/time.md` (IANA zones, half-open overlaps, DST tests, fixed clock).
- Never run `pnpm db:reset`. No database migration in this stage.
- No AI attribution in commit messages (no Co-Authored-By, no "Generated with").
- Every add is a task. A scheduled add is a task plus its linked event (`events.task_id`), created through 4a's `scheduleTask` path.
- Reader ranges: length 15–480 minutes, rounded to 15; default 30 for call/email/text/reply, else 60 (4a's rule). Day search window 09:00–22:00, 30-minute steps; "tonight" starts the search at 18:00 (minute 1080).
- "at N" with no am/pm: 1–7 → pm, 8–11 → am, 12 → noon. "tonight N" → pm. "midnight" is read and then refused as past midnight.
- Times use `formatClock` as-is ("10am", "10:30am"); day labels use 4a's day labels ("Today", "Tomorrow", "Sun", "Dec 14").
- Copy, verbatim:
  - "Enter to schedule"
  - "First free time. Enter to schedule"
  - "Overlaps <title>. Enter schedules it anyway"
  - "Goes to your Inbox. Add a day or a time to schedule it."
  - "No free <length> that day. Enter puts it in your Inbox." (length as 4a's `lengthText`, e.g. "1h")
  - "That time has passed. Enter puts it in your Inbox."
  - "That runs past midnight. Enter puts it in your Inbox."
  - "Enter asks Orbit" (preview) and "Ask Orbit arrives in a later stage." (toast on Enter; text stays)
  - Toasts: "Scheduled: <title>, <day> <time>" with Undo (e.g. "Scheduled: Gym, Sun 10am"); "Added to Inbox: <title>" with Undo (4a).
  - Due chip: "Due " + day label ("Due today", "Due tomorrow", "Due Fri", "Due Dec 18").
- Question rule: ends with "?"; or starts with can/could/should/would/what/how/why; or contains "free time" or "what should I do". do/does/is/am/will/when count only with a trailing "?".
- The strip shows after 2+ characters while focused; hides on blur and after Enter; `aria-live="polite"`; the input has `aria-describedby` pointing at it.
- The browser never uses its own zone: the add bar gets the profile zone, areas and time format from the layout on every page.
- "next <weekday>" = the plain weekday's date plus 7 days, regardless of week start.

## Review Focus

1. **Enter pressed while a preview answer is stale** (typed "gym sunday 10am", then quickly changed to "gym monday 10am", Enter before the new answer): Enter must never send the old text's start. Pinned in Task 5.
2. **Browser zone ≠ profile zone** (browser Tokyo, profile New York): chips, ghost and saved block all in New York time. Pinned in Tasks 1, 3 and 7.
3. **A title made only of parsed words** ("tomorrow 3pm", "due friday"): the task keeps a readable title (the original text, capitalized), never an empty one. Pinned in Task 1.
4. **Half-typed input** ("gym 1", "gym at", "gym 10:7", "12/", "dec"): no crash, no bogus day or time; unrecognized fragments stay in the title. Pinned in Task 1.
5. **The ghost left behind**: after Escape, blur, Enter, or navigating Today → Week, no ghost remains on any view. Pinned in Task 6.

---

### Task 1: The word reader

**Files:**
- Create: `src/modules/tasks/domain/add-text.ts`
- Modify: `src/modules/tasks/domain/task.ts` (`taskFromText` delegates to the reader's no-match path), `src/modules/tasks/domain/index.ts` (export)
- Test: `tests/unit/domain/add-text.test.ts`

**Interfaces:**
- Consumes: `resolveAreaId` (integrations domain), `TaskDeadline`, `LocalDate`, `TimeZoneId`, `Instant`, `addDays`, `localDateAt`.
- Produces:
  - `AddDraftSchema` (Zod) and `type AddDraft = { title: string; lifeAreaId: LifeAreaId | null; minutes: number; day: LocalDate | null; minute: number | null; searchFrom: number | null; due: TaskDeadline | null; question: boolean; matched: { day?: string; time?: string; length?: string; due?: string } }`
  - `readAddText(text: string, ctx: { now: Instant; zone: TimeZoneId; areas: readonly LifeArea[] }): AddDraft`
  - `isQuestion(text: string): boolean`

- [ ] **Step 1: Write the failing table test.** `describe("readAddText")` with `now = 2026-12-09T20:00:00Z` (Wed 3pm New York), zone New York. Rows (input → expected fields):
  - "gym on sunday" → title "Gym", day "2026-12-13", minute null, minutes 60
  - "gym sunday 10am 1h" → title "Gym", day "2026-12-13", minute 600, minutes 60
  - "call mom" → title "Call mom", day null, minute null, minutes 30
  - "study at 7" → minute 1140, day "2026-12-09" (still ahead today)
  - "study at 2" → minute 840, day "2026-12-10" (2pm has passed today)
  - "practice 7-9pm" and "practice from 7 to 9pm" → minute 1140, minutes 120
  - "lunch noon" → minute 720; "party midnight" → minute 0 (refused later by placement)
  - "read tonight" → day "2026-12-09", minute null, searchFrom 1080; "read tonight 9" → minute 1260
  - "dentist wednesday 4pm" → day "2026-12-09" (today, 4pm ahead); "dentist wednesday 2pm" → day "2026-12-16" (passed → next week)
  - "gym next sunday" → "2026-12-20" (plain "sunday" is 2026-12-13, plus 7); "gym next thursday" → "2026-12-17"; "gym next wednesday" → "2026-12-16" (plain "wednesday" is today)
  - "exam dec 14" → day "2026-12-14"; "exam dec 1" → "2027-12-01"; "exam 12/14" → "2026-12-14"; "exam december 14 3pm" → minute 900
  - "essay due friday" → day null, due `{kind:"date", date:"2026-12-11", timeZone NY}`; "essay due friday 5pm" → due `{kind:"instant", at:"2026-12-11T22:00:00Z"}`; "study for chem tomorrow 3pm due friday" → title "Study for chem", day "2026-12-10", minute 900, due date Fri
  - "due wednesday" typed on Wednesday → due date "2026-12-09"
  - "tomorrow 3pm" → title "Tomorrow 3pm" (only parsed words: keep original text capitalized), day "2026-12-10", minute 900
  - "every monday yoga" → title keeps "every monday"? Assert day is null and title "Every monday yoga" (repeats are a non-goal; "every <weekday>" is not a day)
  - "1.5h piano" → minutes 90; "piano 90 min" → 90; "piano 10m" → 15 (rounded to 15); "piano 12h" → 480 (clamped)
  - Half-typed (Review Focus 4): "gym 1", "gym at", "gym 10:7", "12/", "dec" → no day, no minute, title is the input capitalized
  - Questions: "what should I do tonight?", "can I fit gym in", "free time this week" → question true; "do laundry sunday", "will's birthday dinner fri", "when2meet setup" → question false; "do I have class tomorrow?" → true
- [ ] **Step 2: Time rows** (same file, `describe("readAddText across time")`): "tomorrow" on 2026-12-31 → "2027-01-01"; "gym sunday" with now on 2026-03-07T20:00:00Z → "2026-03-08" (spring-forward day) and "gym sunday 10am" keeps minute 600; fall-back 2026-11-01 likewise; zone `Asia/Tokyo` with now 2026-12-09T20:00:00Z (Thu 5am Tokyo) → "tomorrow" = "2026-12-11"; "next sunday" across a month end (now 2026-12-28T15:00:00Z, a Monday) → "2027-01-10".
- [ ] **Step 3: Run** `pnpm vitest run tests/unit/domain/add-text.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 4: Implement** `readAddText`, `isQuestion` and `AddDraftSchema` in `add-text.ts`. Approach: cut matches from a padded copy of the text in this order: due phrase ("due" + day [+ time]), day, time/range, length; then drop dangling on/at/for/from/by and collapse spaces. Area via `resolveAreaId(title, { defaultLifeAreaId: null }, areas)`. If the remaining title is empty, use the original text, trimmed and capitalized. Make 4a's `taskFromText(text, areas)` return `{ title, lifeAreaId, estimateMinutes }` from the same title/area/length rules so the Inbox add and the reader agree (keep its signature; existing 4a tests must still pass).
- [ ] **Step 5: Run** the new file and `tests/unit/domain/task.test.ts`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(tasks): read a day, time, length and due date from the add bar's text`.

### Task 2: Placing a draft

**Files:**
- Modify: `src/modules/planning/domain/free-slot.ts` (add `findSlotOnDay`), `src/modules/tasks/application/schedule.ts` (export the busy-set builder for reuse) 
- Create: `src/modules/tasks/application/add-from-bar.ts` (`planAdd`)
- Test: `tests/unit/domain/free-slot.test.ts`, `tests/unit/application/add-from-bar.test.ts`

**Interfaces:**
- Consumes: `AddDraft` (Task 1); `calendarDays`, `getProfile`, `busyRanges` (schedule.ts; export it); `wallTimeToInstant`; `SLOT_WINDOW`.
- Produces:
  - `findSlotOnDay(input: { busy: readonly InstantRange[]; minutes: number; date: LocalDate; fromMinute: number; now: Instant; zone: TimeZoneId }): Instant | null` — that local day only, from `max(fromMinute, 540, now rounded up to the half hour if date is today)` to 22:00, 30-minute steps, same wall-clock/DST handling as `findFreeSlot`.
  - `type AddPlan = { kind: "inbox" } | { kind: "slot"; start: Instant; end: Instant; overlaps: { title: string }[] } | { kind: "full" } | { kind: "past" } | { kind: "midnight" }`
  - `planAdd(actor: Actor | null, draft: AddDraft, now: Instant, deps: TaskDeps & Pick<IntegrationDeps, "sources" | "items" | "events">): Promise<AddPlan>`

- [ ] **Step 1: Failing tests for `findSlotOnDay`:** first free half hour on a future day; today starts from now rounded up; `fromMinute` 1080 starts at 6pm; a 60-minute task never ends after 22:00; returns null on a full day; on 2026-03-08 New York, 09:00 is 13:00Z (EDT).
- [ ] **Step 2: Failing tests for `planAdd`** (fixtures as in `tests/unit/application/schedule-task.test.ts`, profile New York, now 2026-12-09T20:00:00Z):
  - no day → `{kind:"inbox"}` (also with a due)
  - day + minute free → slot with `overlaps: []`; the slot's start is `wallTimeToInstant(day, minute, NY)`
  - day + minute over a busy event titled "Lab" → slot with `overlaps: [{title:"Lab"}]`; an event ending exactly at the start doesn't overlap (half-open)
  - day, no minute → first free slot that day; day full → `{kind:"full"}`
  - today with a minute already past → `{kind:"past"}`
  - minute + minutes > 1440 (e.g. 11pm 2h, or "midnight") → `{kind:"midnight"}`
  - "tonight" (searchFrom 1080) → slot at or after 6pm
  - all-day and free events don't block, series are expanded (one weekly event on Sunday 10am blocks "gym sunday" at 10am)
  - another user's events are not in the busy set
- [ ] **Step 3: Run** both files. Expected: FAIL.
- [ ] **Step 4: Implement** `findSlotOnDay` and `planAdd`. `planAdd` builds days with `calendarDays(userId, { from: draft.day, to: draft.day }, now, zone, deps)`, busy via `busyRanges`, and overlaps from the busy timed items of that day (titles from the calendar items).
- [ ] **Step 5: Run.** Expected: PASS.
- [ ] **Step 6: Commit** `feat(tasks): place an add-bar draft on its day, with overlaps`.

### Task 3: Adding from the bar, and its Undo

**Files:**
- Modify: `src/modules/tasks/application/add-from-bar.ts` (`addFromBar`), `src/modules/tasks/domain/task.ts` (new Undo kind), `src/modules/tasks/application/use-cases.ts` (`undoTask` handles it), `src/app/(app)/task-action.ts` (`previewAddAction`, `addFromBarAction`)
- Test: `tests/unit/application/add-from-bar.test.ts`, `tests/integration/add-from-bar.test.ts`

**Interfaces:**
- Consumes: `readAddText`, `planAdd`, 4a `addTask` internals / task repository insert, `scheduleTask`, `getProfile`, life-area loading.
- Produces:
  - `TaskUndoSchema` gains `z.strictObject({ kind: z.literal("task_add_scheduled"), taskId: TaskIdSchema, eventId: EventIdSchema })`.
  - `addFromBar(actor, input: unknown /* { text: string (1–500 chars, trimmed); start?: Instant } */, deps, now): Promise<{ id: TaskId; title: string; start: Instant | null; eventId: EventId | null; undo: TaskUndo }>` — refuses a question (`validation_failed`); reads the text with the profile's zone and active areas; Inbox outcomes create the task only (with due, area, length) and return 4a's `task_delete` Undo; a slot creates the task then the block via `scheduleTask` and returns `task_add_scheduled`. `start` is honored only if it falls on the read day in the profile zone and doesn't run past midnight; otherwise `planAdd` decides. If the block fails, delete the new task and rethrow.
  - `undoTask` on `task_add_scheduled`: delete the event (owned, `task_id = taskId`) then the task; missing rows → "Couldn't undo" path (`not_found`/`conflict` as 4a).
  - Actions: `previewAddAction(draft: unknown): Promise<ActionResult<AddPlan>>` (Zod-validates with `AddDraftSchema`), `addFromBarAction(input: unknown): Promise<ActionResult<{ id; title; start; eventId; undo }>>`. Both log IDs and codes only.

- [ ] **Step 1: Failing unit tests:** "gym sunday 10am 1h" creates a task "Gym" (60) and a linked event Sun 15:00Z–16:00Z, Undo kind `task_add_scheduled`; undoing removes both; "essay due friday" creates a task with the date due and no event, Undo `task_delete`; a question refuses and writes nothing; `start` on another day or crossing midnight is ignored (re-planned); `start` on the read day is used even if `planAdd` would pick another; block failure leaves no task; "gym sunday" with Sunday full → Inbox task.
- [ ] **Step 2: Failing integration tests** (`tests/integration/add-from-bar.test.ts`, real local Supabase, two users): the created task and event belong to the actor; user B can't undo A's `task_add_scheduled` (nothing deleted, error); a crafted `start` creates the block at that start only on the read day.
- [ ] **Step 3: Run** `pnpm vitest run tests/unit/application/add-from-bar.test.ts` and `pnpm test:integration tests/integration/add-from-bar.test.ts`. Expected: FAIL.
- [ ] **Step 4: Implement** as in Interfaces; the actions follow the existing `run(...)` pattern in `task-action.ts`.
- [ ] **Step 5: Run** both, plus `tests/unit/domain/task.test.ts`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(tasks): add from the bar as a task with its block, with one Undo`.

### Task 4: The editor carries bar adds and the proposal

**Files:**
- Modify: `src/components/editor/pending.ts`, `src/components/editor/editor-provider.tsx`, `src/app/(app)/layout.tsx`, `src/components/layout/add-bar.tsx` (props only)
- Test: `tests/component/editor-pending.test.ts` (or the existing editor-provider test file), `tests/component/add-bar.test.tsx`

**Interfaces:**
- Consumes: `addFromBarAction`, `previewAddAction` (Task 3).
- Produces:
  - `TaskInputs.addFromBar: { text: string; start?: Instant }`; `TaskText` result gains `start: Instant | null` (existing string and `({title})` callers unchanged).
  - With `start` given, the block is drawn at once like `schedule` does (title and area from the draft), and is replaced by the server's block on success.
  - `Editor.proposal: AddProposal | null` and `Editor.propose(p: AddProposal | null): void`, where `type AddProposal = { date: LocalDate; start: number; end: number; title: string; lifeAreaId: LifeAreaId | null; overlaps: boolean }` (minutes of the local day).
  - Editor actions prop gains `addFromBar` and `previewAdd`.
  - `AddBar` props: `{ zone: TimeZoneId; areas: readonly LifeArea[]; timeFormat: TimeFormat }`, passed from the layout (it already loads the profile; load areas with `loadLifeAreas`).

- [ ] **Step 1: Failing tests:** `taskOp("addFromBar", { text, start }, null, ({title, start}) => …)` draws a pending block at `start` and the toast text uses the result's start; without `start`, nothing is drawn until success; `propose` sets and clears `proposal`; the layout renders `AddBar` with the profile zone (a Settings page render gets "America/New_York", not "UTC").
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the files and `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(editor): bar adds ride the save queue; the add bar publishes its proposal`.

### Task 5: The add bar's preview strip and Enter

**Files:**
- Modify: `src/components/layout/add-bar.tsx`
- Create: `src/components/layout/add-preview.tsx` (the strip)
- Test: `tests/component/add-bar.test.tsx`

**Interfaces:**
- Consumes: `readAddText`, `isQuestion` (Task 1), `AddPlan` (Task 2), `Editor.taskOp`, `Editor.propose`, `Editor.notify`, `previewAdd` (Task 4), 4a `lengthText`, the day-label helper behind `dayLabel`, `formatClock`.
- Produces: the strip (chips: area dot + name, day, "10am to 11am", length, "Due …"; then the preview text from Global Constraints) and Enter behavior per spec §2's table.

- [ ] **Step 1: Failing component tests** (mock `previewAdd`):
  - typing "g" shows no strip; "gym sunday 10am 1h" shows chips "Gym"-area, "Sun", "10am to 11am", "1h" at once, then "Enter to schedule" after the mocked answer
  - each plan kind renders its exact text (slot with overlaps → "Overlaps Lab. Enter schedules it anyway"; day without minute → "First free time. Enter to schedule"; inbox, full ("No free 1h that day. Enter puts it in your Inbox."), past, midnight)
  - "essay due friday" shows "Due Fri" and the Inbox text
  - a question shows "Enter asks Orbit"; Enter keeps the text, calls `notify("Ask Orbit arrives in a later stage.")`, sends nothing
  - Enter on a slot calls `taskOp("addFromBar", { text, start }, …)`, clears the input, hides the strip, and the toast function yields "Scheduled: Gym, Sun 10am"
  - Enter on an Inbox outcome sends `addFromBar` without `start`; the toast yields "Added to Inbox: Essay"
  - Review Focus 1: answers arriving out of order (answer for "gym sunday 10am" after the one for "gym monday 10am") never show; Enter while the latest answer is pending sends no `start`
  - Review Focus 2: with `zone="America/New_York"` and the test environment in another TZ, "tomorrow" chips use New York's date
  - the strip has `aria-live="polite"` and the input's `aria-describedby` points to it; it hides on blur and on Escape
  - the "/" shortcut still focuses the bar
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Read on every change; request placement for drafts with a day after ~250ms of no typing; keep only the answer whose request matches the current text; publish `propose(...)` for slot plans (and `null` otherwise, on blur, Escape, Enter). Styles per prototype `.parse` / `.pchip`, including the 760px layout.
- [ ] **Step 4: Run** the file and `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(add-bar): a live preview of what you typed, and Enter puts it there`.

### Task 6: The ghost on Today and Week

**Files:**
- Modify: `src/components/calendar/day-timeline.tsx`, `src/components/calendar/week-grid.tsx` (and `drag-ghost.tsx` if a "proposal" variant is needed)
- Test: `tests/component/calendar-blocks.test.tsx` (or a new `tests/component/add-ghost.test.tsx`)

**Interfaces:**
- Consumes: `Editor.proposal` (Task 4), the drag-ghost visuals (`Ghost` / `DragGhost`).
- Produces: a dashed, non-interactive block (`aria-hidden="true"`, `pointer-events: none`) with the title and "10am to 11am", drawn above other blocks on the column whose date equals `proposal.date`, on Today's timeline and the Week grid only.

- [ ] **Step 1: Failing tests:** with a proposal for the shown day, Today draws one ghost at the right top/height; Week draws it in the matching column only; a proposal for a day not shown draws nothing; clearing the proposal removes it; Review Focus 5: unmounting Today and mounting Week with the proposal cleared leaves no ghost; a drag in progress still shows its own ghost (the proposal never replaces a drag's ghost).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** and `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(calendar): the add bar's proposal shows as a ghost block`.

### Task 7: End-to-end and docs

**Files:**
- Create: `tests/e2e/add-bar.spec.ts`
- Modify: `docs/TESTING.md` (new suites), `docs/superpowers/specs/2026-12-04-orbit-v1-design.md` (spec §7 amendments)

- [ ] **Step 1: Write the E2E specs** (desktop and mobile; browser `timezoneId: "Asia/Tokyo"`, profile New York via `signInInNewYork`; unique titles per test):
  - On Week (desktop): type "gym sunday 10am 1h" → strip shows "10am to 11am"; a ghost appears in Sunday's column; Enter → toast starts "Scheduled: Gym, Sun 10am"; reload → the block is on Sunday 10am New York; Undo (before reload, in a second run) removes it.
  - "essay due friday" → toast "Added to Inbox: Essay"; /inbox lists it with "Due Fri" (or the right label for the run day).
  - "what should I do tonight?" → strip "Enter asks Orbit"; Enter → toast "Ask Orbit arrives in a later stage."; the input still holds the text.
  - An overlap: seed an event Sunday 10–11am; "gym sunday 10am" → strip "Overlaps …"; Enter → block exists alongside the event.
  - Make day-relative assertions robust to the run day (compute the expected labels in New York like `tests/e2e/tasks.spec.ts` does).
- [ ] **Step 2: Run** `pnpm test:e2e tests/e2e/add-bar.spec.ts`. Expected: PASS.
- [ ] **Step 3: Docs:** TESTING.md lists the reader table, placement, add-from-bar integration and e2e suites; parent spec gets 4b spec §7's two amendments.
- [ ] **Step 4: Run** `pnpm check && pnpm test:integration && pnpm test:e2e`. Expected: all PASS.
- [ ] **Step 5: Commit** `test(e2e): the add bar; docs for Stage 4b`.
