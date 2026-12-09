# Stage 4a: Tasks and Inbox Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tasks you add without a time land in one "needs a time" list (Inbox tab, Today's side column, Week's tray) with an Orbit-suggested slot, and can be scheduled, dragged onto the calendar, checked off, edited and undone; Canvas assignments get the same Schedule and check-off.

**Architecture:** A scheduled task is a normal Orbit event linked by `events.task_id`, so every Stage 3 tool works on it. Slots come from a pure `planning` domain function over the busy events of the next 14 days, assigned greedily on the server. Task operations ride the existing editor provider's save queue, toast and Undo, with new ops beside the event ones.

**Tech Stack:** Next.js 16 (App Router, server actions), React 19, Supabase Postgres + RLS, Zod, Vitest (unit, component with jsdom, integration against local Supabase), Playwright.

**Spec:** `docs/superpowers/specs/2026-12-09-stage-4a-tasks-inbox-design.md` (parent: `docs/superpowers/specs/2026-12-04-orbit-v1-design.md` §8 Stage 4).

## Global Constraints

- Layers per `.claude/rules/architecture.md`: domain pure (no I/O, no `Date.now()`; pass `now` and ids in), components never import infrastructure, composition roots are `src/app/**/data.ts` and `*-action.ts`.
- Every action resolves the actor and checks ownership in the application layer; RLS (`to authenticated`, `owner_id = auth.uid()`, `with check`) enforces it again.
- Logs carry ids and error codes only, never task titles (`.claude/rules/privacy-security.md`).
- Time rules (`.claude/rules/time.md`): instants vs local dates; slot search in local wall-clock time in the profile zone; tests cover spring-forward (2026-03-08) and fall-back (2026-11-01) in `America/New_York`, and a viewer zone different from the server zone, with an injected clock.
- Never run `pnpm db:reset`. Apply migrations with `pnpm exec supabase migration up`, then `pnpm db:types`.
- Slot window 09:00–22:00 local, 30-minute step, start rounded up to the next half hour from now, 14 days including today. Only timed, busy, not-cancelled events block (series expanded); all-day and free events don't.
- Task length: 15 to 480 minutes in 15-minute steps; null means 60. Add-bar default: 30 if the text has `call`, `email`, `text` or `reply` (word match, any case), else 60.
- No Claude attribution in commit messages.
- Copy, verbatim from the spec:
  - Inbox subtitle "Things you added without a time. Orbit suggests one for each."; empty "Nothing waiting. Anything you add without a time lands here."; row slot "Free Thu 9:00am" or "No free slot in 2 weeks"; button "Schedule then".
  - Today heading "Not scheduled yet"; hint "Drag into a free slot, or press Schedule to take the first one that fits."; empty "Everything has a time."; button "Schedule".
  - Week tray "Needs a time, drag onto a day:"; empty "Everything in your Inbox has a time."
  - Toasts: "Scheduled: Buy groceries, Thu 9:00am", "Back in your Inbox", "Done: Buy groceries", "Task deleted", "Added to Inbox: Buy groceries", "That runs past midnight.", "Couldn't undo". Each success toast has Undo.
  - Row notes: "Was planned Tue 3:00pm", "Working on it Thu 3:00pm", "Due Fri", red "Overdue".
- Day labels in slot and toast text: "Today", "Tomorrow", a short weekday ("Thu") within 6 days, else "Thu Dec 17"; time from the existing `formatClock` with the profile's time format.

## Review Focus

1. **A task scheduled across the DST change** (a slot found at 9:00am on 2026-11-01 must start at 9:00am local, and a 60-minute block that day lasts 60 real minutes): pinned in Task 3 and Task 6.
2. **Two tabs or a stale page scheduling the same task twice:** the second schedule must not make a second block (unique `task_id` and the "already scheduled" check refuse it, with "Couldn't save"): pinned in Task 6.
3. **A missed task rescheduled, then Undo:** the block returns to its old time and the task shows as missed again, not deleted: pinned in Task 6.
4. **An archived area on a task:** the dot falls back to no area, and the card's area picker doesn't offer it, the same as events: pinned in Task 2 (`taskAreaId`).
5. **A Canvas sync after the student edits a Canvas task's length or checks it off:** length, area and done survive the upsert: pinned in Task 1 (integration).

---

### Task 1: Migration: task length, the event→task link, column grants, restore carries the link

**Files:**
- Create: `supabase/migrations/20261211000000_tasks_inbox.sql`
- Modify: `src/infrastructure/db/database.types.ts` (regenerated)
- Test: `tests/integration/tasks-inbox.test.ts`

**Interfaces:**
- Produces: `tasks.estimate_minutes int null check (estimate_minutes between 15 and 480 and estimate_minutes % 15 = 0)`; `unique (owner_id, id)` on `tasks`; `events.task_id uuid null`, `foreign key (owner_id, task_id) references tasks (owner_id, id) on delete set null (task_id)`; `create unique index events_task_id on events (task_id) where task_id is not null`; table-wide `update` on `tasks` revoked from `authenticated`, then `grant update (title, life_area_id, estimate_minutes, due_at, due_date, due_time_zone, status, completed_at) on public.tasks to authenticated`; events keep their current table-wide grants (no column grants exist on `events`); `restore_event(jsonb, uuid)` recreated so its insert copies `task_id`.

- [ ] **Step 1: Write the failing integration tests** in `tests/integration/tasks-inbox.test.ts`, using the two-user helpers in `tests/integration/helpers.ts`:
  - `estimate_minutes` accepts 15 and 480, rejects 10, 490 and 20.
  - Owner B can't select or update A's task, and can't insert an event with `task_id` = A's task (FK on `(owner_id, task_id)` fails).
  - Two events with the same `task_id` → unique violation.
  - Deleting a task leaves its event with `task_id` null.
  - `restore_event` with a JSON carrying `task_id` re-inserts the event linked.
  - An authenticated update of `source` or `external_id` on a task is refused (permission denied); an update of `estimate_minutes` and `status` succeeds.
  - Review Focus 5: a Canvas upsert (`SupabaseSyncedItemRepository.upsertTasks`) after setting `estimate_minutes = 90`, `status = 'done'`, `life_area_id = X` leaves all three unchanged and updates the title.
- [ ] **Step 2:** Run `pnpm test:integration tests/integration/tasks-inbox.test.ts`. Expected: FAIL (column `estimate_minutes` does not exist).
- [ ] **Step 3: Write the migration.** Header comment with a rollback line, as in earlier migrations. Recreate `restore_event` with `create or replace`, the same body plus `task_id` in both column lists. Note: sync's upsert sets `title` and the due columns, which stay granted.
- [ ] **Step 4:** `pnpm exec supabase migration up && pnpm db:types`, then rerun the tests. Expected: PASS. Run `pnpm test:integration` in full. Expected: PASS (the existing event and sync suites still pass with the new grants).
- [ ] **Step 5: Commit** `feat(db): task length, events link to their task, task column grants`.

### Task 2: Tasks domain: one task shape, urgency, missed, add-text defaults, task Undo

**Files:**
- Modify: `src/modules/tasks/domain/task.ts`, `src/modules/tasks/domain/index.ts`
- Modify: `src/modules/integrations/domain/synced-items.ts` (`StoredTask` becomes an alias of `Task`, or is removed and its users import `Task`; builder's choice), `src/infrastructure/db/mappers.ts` (`storedTaskFromRow` → `taskFromRow`), `src/infrastructure/db/synced-item-repository.ts` (selects the link: `events!events_task_fk(id, start_at, end_at)` or a second query; builder's choice), `src/modules/events/domain/calendar.ts` (type only), `tests/unit/application/integrations-fakes.ts`, `tests/unit/domain/calendar.test.ts` fixtures
- Test: `tests/unit/domain/task.test.ts` (rewritten)

**Interfaces:**
- Produces, in `@/modules/tasks/domain`:
  - `interface TaskBlock { eventId: EventId; start: Instant; end: Instant }`
  - `interface Task { id: TaskId; title: string; lifeAreaId: LifeAreaId | null; estimateMinutes: number | null; due: TaskDeadline | null; status: TaskStatus; completedAt: Instant | null; source: "orbit" | "canvas"; calendarSourceId: CalendarSourceId | null; externalId: string | null; block: TaskBlock | null; createdAt: Instant }` (Zod `TaskSchema` with the same fields; `notes`, `priority`, `spentMinutes`, `parentTaskId`, `ownerId`, `updatedAt` and their helpers `remainingMinutes`, `canTransitionTask`, `transitionTask` are removed with their tests).
  - `DEFAULT_TASK_MINUTES = 60`; `taskLength(task: Pick<Task, "estimateMinutes">): number`.
  - `isOpenTask(task: Pick<Task, "status">): boolean` (kept: todo, in_progress, blocked).
  - `missedStart(task: Task, now: Instant): Instant | null`: the block's start when the task is open and `block.end <= now`, else null.
  - `needsTime(task: Task, now: Instant): boolean`: open and (`block === null` or missed).
  - `byUrgency(zone: TimeZoneId): (a: Task, b: Task) => number`: tasks with a due first, by due instant ascending (a date due counts as the start of the next local day in its own zone, i.e. end of that day); then tasks without one, newest `createdAt` first; ties by id.
  - `taskFromText(text: string, areas: readonly LifeArea[]): { title: string; lifeAreaId: LifeAreaId | null; estimateMinutes: 30 | 60 }`: trimmed, first letter capitalized, area from `resolveAreaId(title, { defaultLifeAreaId: null }, areas)`, 30 for `/\b(call|email|text|reply)\b/i`.
  - `taskAreaId(task: Task, source: Pick<CalendarSource, "defaultLifeAreaId"> | null, areas: readonly LifeArea[]): LifeAreaId | null`: the stored area when it's an active (not archived) area, else `resolveAreaId(task.title, source ?? { defaultLifeAreaId: null }, areas)`.
  - `TaskPatchSchema` (strict, at least one key): `title` 1–500 trimmed, `lifeAreaId` nullable uuid, `estimateMinutes` 15–480 multiple of 15, `due` `{ kind: "date", date, timeZone } | null`.
  - `type TaskUndo = { kind: "task_status"; taskId: TaskId; status: "todo" | "done"; completedAt: Instant | null } | { kind: "task_patch"; taskId: TaskId; fields: TaskFields } | { kind: "task_delete"; taskId: TaskId } | { kind: "task_restore"; task: RestorableTask }` and `TaskUndoSchema` (strict). `TaskFields` is the stored shape of the patchable fields; `RestorableTask` is an Orbit task's columns (id, title, lifeAreaId, estimateMinutes, due, status, completedAt, createdAt).

- [ ] **Step 1: Write the failing tests** in `tests/unit/domain/task.test.ts`:
  - `taskLength({ estimateMinutes: null }) === 60`.
  - `missedStart`: block ended at `now` → its start; block ends after now → null; done task with an ended block → null; no block → null.
  - `needsTime`: open without block → true; open with a future block → false; missed → true; done → false.
  - `byUrgency("America/New_York")`: `[noDueOld, dueFri, overdue, noDueNew]` sorts to `[overdue, dueFri, noDueNew, noDueOld]`; a date due "2026-12-11" ranks after an instant due 2026-12-11T20:00Z and before 2026-12-12T06:00Z.
  - `taskFromText("  email Prof. Okafor ", areas)` → `{ title: "Email Prof. Okafor", estimateMinutes: 30 }`; `"buy groceries"` → `"Buy groceries"`, 60; `"texture study"` → 60 (word match only); `"gym"` with a gym-kind area → that area's id.
  - Review Focus 4: `taskAreaId` with a stored archived area → falls back to the keyword area (or null).
  - `TaskPatchSchema` rejects `estimateMinutes: 20`, `title: "   "`, `{}`; `TaskUndoSchema` rejects unknown keys.
- [ ] **Step 2:** `pnpm test tests/unit/domain/task.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the shape and functions above; update the mapper (reads `estimate_minutes`, `life_area_id`, `source`, `created_at`, `completed_at`, and the linked event as `block`, choosing the event whose `task_id` is this task), the synced-item repository's selects, `buildCalendar`'s `tasks` type, and the fakes and fixtures.
- [ ] **Step 4:** `pnpm check` and `pnpm test:integration tests/integration/integrations-repositories.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `refactor(tasks): one task shape with its block, urgency, missed and add-text defaults`.

### Task 3: Planning domain: free slots

**Files:**
- Create: `src/modules/planning/domain/free-slot.ts`; export from `src/modules/planning/domain/index.ts`
- Test: `tests/unit/domain/free-slot.test.ts`

**Interfaces:**
- Produces:
  - `const SLOT_WINDOW = { startMinute: 540, endMinute: 1320, stepMinutes: 30, days: 14 } as const`
  - `findFreeSlot(input: { busy: readonly InstantRange[]; minutes: number; now: Instant; zone: TimeZoneId }): Instant | null`: walks local dates from today for 14 days; on each, candidate starts at local wall-clock minutes 540, 570, … while `start + minutes <= 1320`; on today, skips candidates before `now` rounded up to the next half hour; converts with the events domain's `wallTimeToInstant` (a wall time in the spring-forward gap is skipped); returns the first candidate whose `[start, start + minutes)` overlaps no busy range (half-open, `rangesOverlap`).
  - `assignSlots<T>(items: readonly T[], input: { busy: readonly InstantRange[]; now: Instant; zone: TimeZoneId; minutesOf: (item: T) => number }): Map<T, Instant | null>`: in order, each found slot is added to `busy` before the next item.
- Note: `wallTimeToInstant` lives in `@/modules/events/domain`; domain modules may import other domain modules.

- [ ] **Step 1: Write the failing tests** (clock injected, zone `America/New_York`):
  - now Thu 2026-12-10 08:10 local, nothing busy, 60 min → Thu 09:00 local.
  - now Thu 10:05 → 10:30 (rounded up); now exactly 10:30 → 10:30.
  - Busy 09:00–10:00 → 10:00; busy 09:15–09:45 with 30 min → 09:45 is not a candidate, so 10:00.
  - 60-minute task at 21:20 local → not today (21:30 + 60 > 22:00), so tomorrow 09:00; a 30-minute task at 21:20 → 21:30.
  - Every candidate busy for 14 days → null; a slot on day 15 is not returned.
  - Fall-back day 2026-11-01: busy none, now 2026-11-01T05:00Z (01:00 EDT) → 09:00 EST = 2026-11-01T14:00Z, and a block found there of 60 minutes ends 15:00Z.
  - Spring-forward 2026-03-08: slot 09:00 EDT = 13:00Z.
  - Viewer zone `Asia/Tokyo` with the process zone left as is: 09:00 Tokyo = 00:00Z.
  - `assignSlots` on three 60-minute items with nothing busy → 09:00, 10:00, 11:00 (each slot is busy for the next); an item that doesn't fit → null and later items still assigned.
- [ ] **Step 2:** `pnpm test tests/unit/domain/free-slot.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Rerun. Expected: PASS.
- [ ] **Step 5: Commit** `feat(planning): first free slot and greedy slot assignment`.

### Task 4: Events carry their task

**Files:**
- Modify: `src/modules/events/domain/stored-event.ts`, `src/modules/events/domain/edit.ts` (`RestorableEvent`, `RestorableEventSchema`), `src/modules/events/domain/calendar.ts`, `src/infrastructure/db/mappers.ts` (`eventFromRow`, `newEventToJson`, `restorableToJson`), `src/infrastructure/db/event-repository.ts`, `src/modules/events/application/edit-events.ts` (only if the restore Undo needs it), `tests/unit/application/fakes.ts`
- Test: `tests/unit/domain/calendar.test.ts`, `tests/unit/application/edit-events.test.ts`, `tests/integration/event-editing.test.ts`

**Interfaces:**
- Consumes: `Task`, `isOpenTask`, `missedStart`, `taskAreaId` (Task 2).
- Produces:
  - `StoredEvent.taskId: TaskId | null` (so `NewEvent` and `OwnedEvent` have it); `RestorableEvent` and its schema gain `taskId: TaskIdSchema.nullable()`.
  - `NewEventInputSchema` and `EventPatchSchema` stay without `taskId`: no client sets a link through the event actions. `createEvent` inserts `taskId: null`; series rows and exceptions get `null`.
  - `CalendarItem.task: { id: TaskId; done: boolean; blockStart: Instant | null; missed: boolean } | null`: on an event linked to a task, that task (`blockStart` = the event's start); on a due item, its own block (`blockStart` = the block's start or null, `missed` from `missedStart`); null otherwise. `buildCalendar`'s `tasks` input supplies the linked tasks: the loader passes every task linked to an event in range, plus the due ones.
  - A due item's `lifeAreaId` uses `taskAreaId`.

- [ ] **Step 1: Write the failing tests:**
  - calendar: an event with `taskId` of an open task → `item.task = { id, done: false, blockStart: event start, missed: false }`; of a done task → `done: true`; a due Canvas task with a block that ended → `task.missed: true`, `blockStart` set; an Orbit task with a due date doesn't appear in `due` (no calendar source).
  - edit-events: deleting a task's block returns a `restore` Undo whose event has `taskId`; undoing it re-inserts with `taskId` (fake records it); `createEvent` with a `taskId` key in the input is rejected by the strict schema.
  - integration: delete then `undoEdit` of a linked event leaves `events.task_id` set.
- [ ] **Step 2:** Run the three files. Expected: FAIL.
- [ ] **Step 3: Implement.** The event repository's selects include `task_id`; `listRange` callers that build the calendar also need the linked tasks: extend `getCalendar` (`src/modules/integrations/application/views.ts`) to load the tasks linked to the range's events (this task adds `listByIds(ownerId, ids: readonly TaskId[]): Promise<Task[]>` to the integrations item port and `SupabaseSyncedItemRepository`, and `getCalendar` passes the tasks linked to the range's events by the end of this task).
- [ ] **Step 4:** `pnpm check && pnpm test:integration`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(events): an event knows its task; restore keeps the link`.

### Task 5: Tasks application: repository and the task use cases

**Files:**
- Create: `src/modules/tasks/application/use-cases.ts`, `src/infrastructure/db/task-repository.ts`, `src/app/(app)/task-action.ts`
- Modify: `src/modules/tasks/application/task-repository.ts` (reshaped port), `src/app/(app)/data.ts` (wire `tasks: new SupabaseTaskRepository(db)`), `src/modules/profile/application/account-use-cases.ts` (only if export/delete touches the task type)
- Test: `tests/unit/application/tasks.test.ts`, fakes in `tests/unit/application/fakes.ts`, `tests/integration/repositories.test.ts` (task repository round trip)

**Interfaces:**
- Consumes: Task 2's types and schemas.
- Produces:
  - Port `TaskRepository { newId(): TaskId; get(ownerId, id): Promise<Task | null>; listOpen(ownerId): Promise<Task[]>; insert(ownerId, task: RestorableTask & { source: "orbit" }): Promise<void>; update(ownerId, id, fields: Partial<TaskFields & { status: TaskStatus; completedAt: Instant | null }>): Promise<void>; remove(ownerId, id): Promise<void> }`. Writes that match no row throw `DomainError("not_found")`.
  - `TaskDeps = { tasks: TaskRepository; areas: LifeAreaRepository; profiles: ProfileRepository }`.
  - Use cases (each `(actor: Actor | null, input: unknown, deps: TaskDeps, now: Instant)` or without `now` where unused; Zod-validated input):
    - `addTask({ text })` → `{ id: TaskId; title: string; undo: TaskUndo }` (`task_delete`). Uses `taskFromText`; empty text after trim → `validation_failed`.
    - `updateTask({ taskId, patch: TaskPatch })` → `{ undo: TaskUndo }` (`task_patch` with the old values of the patched keys). A Canvas task refuses `title` and `due` (`validation_failed`); an area must be the actor's active area.
    - `setTaskDone({ taskId, done: boolean })` → `{ undo: TaskUndo }` (`task_status` with the old status and `completedAt`); done sets `completedAt = now`.
    - `deleteTask({ taskId })` → `{ undo: TaskUndo }` (`task_restore`). Refuses a Canvas task and a task with a block (`validation_failed`).
    - `undoTask(undo: TaskUndo)` → void; replays it.
  - Server actions in `task-action.ts`, same `run` shape as `event-action.ts` (ok/savedAt, logs `tasks.<op>_failed` with `taskId` and code only): `addTaskAction`, `updateTaskAction`, `setTaskDoneAction`, `deleteTaskAction`, `undoTaskAction`. Each returns `ActionResult<{ undo: TaskUndo; … }>`.

- [ ] **Step 1: Write the failing tests** (`tests/unit/application/tasks.test.ts`): add → stored with source orbit and the text defaults, Undo deletes; update of length and area → Undo restores the old values; update of a Canvas task's title → validation_failed; done → completedAt = now, Undo → todo and null; delete of an Orbit task without block → gone, Undo restores id and createdAt; delete of a task with a block → validation_failed; delete of a Canvas task → validation_failed; another user's task in each use case → not_found (via `requireOwned`); no actor → `unauthenticated`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement** the port, the use cases, the Supabase adapter (reads `tasks` with the linked event for `block`, as Task 2's mapper does) and the actions.
- [ ] **Step 4:** `pnpm check && pnpm test:integration tests/integration/repositories.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(tasks): add, edit, check off, delete and undo tasks`.

### Task 6: Schedule a task, and the needs-a-time list with slots

**Files:**
- Modify: `src/modules/tasks/application/use-cases.ts` (or a new `schedule.ts` beside it), `src/app/(app)/task-action.ts`, `src/app/(app)/data.ts` (`loadTaskList`)
- Test: `tests/unit/application/tasks.test.ts`, `tests/unit/application/task-list.test.ts`

**Interfaces:**
- Consumes: `findFreeSlot`, `assignSlots` (Task 3); `EditDeps` and the event repository (Task 4); `buildCalendar` for the busy set.
- Produces:
  - `scheduleTask(actor, input: { taskId: TaskId; start: Instant }, deps: TaskDeps & EditDeps, now: Instant)` → `{ id: EventId; undo: Undo }` (the events Undo type):
    - no block → inserts a timed event `[start, start + taskLength)` in the profile zone with the task's title, `lifeAreaId` = `taskAreaId(...)`, `areaSetByUser: false`, `busy: true`, `taskId`; Undo `{ kind: "delete", eventId }`.
    - missed block → updates that event's timing to the new range; Undo `{ kind: "patch", eventId, fields: { timing: oldTiming } }`.
    - a block that hasn't ended, or a closed task → `validation_failed`.
  - `getTaskList(actor, now, deps)` → `{ needsTime: Task[]; slots: Record<TaskId, Instant | null>; count: number }`: `needsTime` = open Orbit tasks where `needsTime(task, now)`, sorted `byUrgency(zone)`; slots assigned with `assignSlots` over `needsTime` first, then open Canvas tasks that need a time (by due), using each task's `taskLength`; busy = every timed, busy, not-cancelled item of `buildCalendar` over `[today, today + 15)` in the profile zone (the extra day covers a slot ending after midnight of day 14's local date).
  - `scheduleTaskAction(input)` in `task-action.ts` → `ActionResult<{ id: EventId; undo: Undo }>`; its Undo is replayed by the existing `undoEventAction`.
  - `loadTaskList(now)` in `data.ts` → `getTaskList(...)` plus `asOf` (the server's time before the read, as `loadCalendar` does).

- [ ] **Step 1: Write the failing tests:**
  - schedule a new task at 2026-12-10T14:00Z → an event 14:00–15:00Z linked, zone from the profile, Undo deletes it; length 45 → ends 14:45Z.
  - Review Focus 1: schedule at 2026-11-01T14:00Z (09:00 EST) with length 60 → ends 15:00Z.
  - Review Focus 2: schedule a task whose block hasn't ended → validation_failed, and the events fake still holds one block.
  - Review Focus 3: a missed task scheduled again → the same event id moves; applying its Undo (via `undoEdit`) puts the old timing back, and `needsTime` is true again.
  - Schedule another user's task → not_found.
  - `getTaskList`: three open Orbit tasks, a done one, one with a future block, one missed → `needsTime` has four (the missed one included) in urgency order; slots are distinct and avoid a busy event; an all-day event doesn't block; a Canvas task without block gets a slot after the Orbit ones.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(tasks): schedule a task and suggest a slot for each`.

### Task 7: Editor provider: task operations, Undo for both kinds, pending rows

**Files:**
- Modify: `src/components/editor/editor-provider.tsx`, `src/components/editor/pending.ts`, `src/app/(app)/layout.tsx` (pass the task actions)
- Test: `tests/component/editor-provider.test.tsx`

**Interfaces:**
- Consumes: the task actions (Tasks 5, 6).
- Produces:
  - `EditorActions` gains `addTask`, `updateTask`, `setTaskDone`, `deleteTask`, `undoTask`, `schedule`.
  - `Save` gains `{ op: "schedule"; input: { taskId; start }; item: CalendarItem; text: string }` (the item is the new block, drawn by `applyPending` like a create until the server has it; for a missed task it replaces the old block like an update), and `{ op: "task"; action: "addTask" | "updateTask" | "setTaskDone" | "deleteTask"; input; taskId: TaskId | null; text: string; item: null }`. The done Undo becomes `Undo | TaskUndo`; Undo of a `task_*` kind sends `undoTask`, any other `undo`. A failed Undo shows "Couldn't undo" (spec §5: a restore hitting the unique link).
  - `Editor` gains `schedule(task: { id: TaskId; title: string; lifeAreaId: LifeAreaId | null; minutes: number }, start: Instant, text: string): void`, `taskOp(action, input, taskId: TaskId | null, text: string): void`, and `hiddenTasks: ReadonlySet<TaskId>` (tasks with a schedule, done or delete save in flight, or saved and not yet in a view read after it), plus `useTaskList(list, asOf)` that filters `hiddenTasks` and records `refreshed(asOf)`, as `usePendingDays` does.
  - Saves of one task queue under the key `task:<id>`; a schedule queues under it too.

- [ ] **Step 1: Write the failing component tests** with fake actions: `schedule` draws the block at once and the toast reads the given text with Undo; Undo sends `undo` with the events Undo; `taskOp("setTaskDone")` hides the row via `hiddenTasks` until a refresh with a later `asOf`; Undo of a task op sends `undoTask`; a failed `undoTask` shows "Couldn't undo"; two task ops on one task reach the fake in order.
- [ ] **Step 2:** `pnpm test tests/component/editor-provider.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(editor): task saves, schedules and their Undo in the save queue`.

### Task 8: Inbox page, task card, tab badge

**Files:**
- Create: `src/components/tasks/task-row.tsx` (check circle, dot, title, length, due note, missed note), `src/components/tasks/task-card.tsx`, `src/components/tasks/inbox-list.tsx`, `src/components/tasks/format.ts` (`lengthText(minutes)` "45 min" / "1h" / "1h 30m"; `dayLabel(instant, now, zone)` per Global Constraints; `dueText(task, now, zone)` "Due Fri" / "Overdue")
- Modify: `src/app/(app)/inbox/page.tsx`, `src/components/layout/tab-nav.tsx` (count badge), `src/app/(app)/layout.tsx` (load the count with `loadTaskList` or a cheaper count; builder's choice)
- Test: `tests/component/inbox.test.tsx`, `tests/component/task-card.test.tsx`, `tests/component/tab-nav.test.tsx`

**Interfaces:**
- Consumes: `loadTaskList` (Task 6), `Editor.schedule`, `Editor.taskOp`, `useTaskList` (Task 7).
- Produces: `TaskRow` (reused by Today and Week in Task 9) and `TaskCard` (opened from any row and from Due items in Task 9). `TaskCard` props: `{ task: Task; areas: readonly LifeArea[]; zone: TimeZoneId; onClose(): void }`; it collects edits and on close sends one `updateTask` (only changed keys) with toast "Task updated"; Delete sends `deleteTask` with "Task deleted". Canvas tasks show title and due read-only and no Delete; a task with a block shows no Delete.

- [ ] **Step 1: Write the failing component tests:**
  - Inbox renders the subtitle, rows in the given order with "Free Thu 9:00am" (fixed now Mon 2026-12-07, slot Thu 2026-12-10 09:00 America/New_York), "No free slot in 2 weeks" and no button for a null slot, "Due Fri", red "Overdue", and "Was planned Tue 3:00pm" for a missed one.
  - "Schedule then" calls `schedule` with the row's slot and the text "Scheduled: Buy groceries, Thu 9:00am".
  - The check circle calls `taskOp("setTaskDone", { taskId, done: true }, …, "Done: Buy groceries")`.
  - Empty list → "Nothing waiting. Anything you add without a time lands here."
  - Task card: change length to 45 and close → one `updateTask` with `{ estimateMinutes: 45 }`; no change → nothing sent; Canvas task → title not editable, no Delete; length options run 15…480 by 15.
  - Tab badge shows "3" for three items and nothing for zero.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement**, following the prototype's Inbox markup and styles (`docs/design/prototype.html`, `#inbox`, `.rows.ibx`).
- [ ] **Step 4:** `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(inbox): the needs-a-time list with suggested slots, and the task card`.

### Task 9: Today's list, Canvas rows, Week's tray, drag from the list

**Files:**
- Create: `src/components/tasks/not-scheduled-list.tsx`, `src/components/tasks/inbox-tray.tsx`, `src/components/tasks/use-list-drag.ts`
- Modify: `src/components/calendar/today-view.tsx`, `src/components/calendar/due-list.tsx`, `src/components/calendar/week-view.tsx`, `src/components/calendar/day-timeline.tsx` and `src/components/calendar/week-grid.tsx` (expose what a list drag needs: the scroller, the drag store and the timeline geometry, through a small context or props; builder's choice), `src/app/(app)/page.tsx` and `src/app/(app)/week/page.tsx` (load the task list)
- Test: `tests/component/today.test.tsx`, `tests/component/week.test.tsx`, `tests/component/list-drag.test.tsx`

**Interfaces:**
- Consumes: `TaskRow`, `TaskCard` (Task 8); `Editor.schedule`, `useTaskList` (Task 7); `useDragGesture`, `DragGhost`, `snap`, `minuteAtY`, `wallTimeToInstant` (3c-2).
- Produces:
  - Today side column: the open panel (as today), then "Not scheduled yet" (hint, rows with grip and Schedule using the server slot, toast "Scheduled: <title>, <day label> <time>"; empty text), then "Due from Canvas".
  - Due rows: check circle ("Done: <title>"), grip and Schedule while `task.blockStart === null || task.missed`; "Working on it <day> <time>" while scheduled; "Was planned <day> <time>" when missed; clicking the row opens `TaskCard`.
  - Week: the tray above the grid with chips (grip, dot, title, length), "+N more" linking to `/inbox` past the builder's chosen count; empty text.
  - `useListDrag(task)`: a pointer drag from a row or chip shows a ghost of the task's length that snaps to 15 minutes over the `[data-day]` column under the pointer; dropping calls `schedule` at that wall time in the profile zone; a drop where `start + length` passes midnight shows "That runs past midnight." and schedules nothing; dropping outside a column cancels.

- [ ] **Step 1: Write the failing component tests:** Today shows the three sections in order with the given rows; Schedule calls `schedule` with the row's slot; a Canvas row with a future block shows "Working on it Thu 3:00pm" and no Schedule; a missed Canvas row shows "Was planned Tue 3:00pm" and Schedule; Week shows the tray chips and the empty text; list drag (pointer events over a mocked column rect, as `drag-move.test.tsx` does): a drop at y for 10:20 schedules 10:15; a drop at 23:30 with a 60-minute task shows "That runs past midnight." and doesn't schedule; Escape cancels.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(calendar): not scheduled yet, Canvas schedule and check-off, Week tray, drag from the list`.

### Task 10: A task's block, and the minimal add bar

**Files:**
- Modify: `src/components/editor/event-form.tsx`, `src/components/editor/editor-provider.tsx` (delete text for a task block), `src/components/calendar/event-block.tsx` (done style), `src/components/layout/add-bar.tsx`, `src/app/(app)/layout.tsx` (if the add bar needs the action passed)
- Test: `tests/component/event-card.test.tsx`, `tests/component/calendar-blocks.test.tsx`, `tests/component/add-bar.test.tsx`

**Interfaces:**
- Consumes: `CalendarItem.task` (Task 4); `Editor.taskOp` (Task 7).
- Produces:
  - Card of an item with `task !== null` and `kind === "event"`: a **Done** checkbox (sends `setTaskDone`, toast "Done: <title>"), Delete labelled **Unschedule** (the existing delete op with text "Back in your Inbox"), no Repeats control.
  - Block with `task.done`: a check mark and a muted title (prototype's done style).
  - Add bar: Enter sends `addTask` with the text, clears the input and shows "Added to Inbox: <title>" (title from the action result) with Undo; empty input does nothing; the "/" shortcut stays. The Stage 1 "Adding arrives with tasks." notice is removed.

- [ ] **Step 1: Write the failing component tests:** a task block's card shows Done and Unschedule and no Repeats; Done sends `setTaskDone` with `done: true`; Unschedule sends the delete with "Back in your Inbox"; a done block renders the check; the add bar sends `addTask({ text: "buy groceries" })` and clears; empty Enter sends nothing.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(tasks): a task's block has Done and Unschedule; the add bar adds to the Inbox`.

### Task 11: End-to-end, docs

**Files:**
- Create: `tests/e2e/tasks.spec.ts`
- Modify: `docs/DATA_MODEL.md` (tasks columns, `events.task_id`), `docs/TESTING.md` (the new suites), `docs/superpowers/specs/2026-12-04-orbit-v1-design.md` (§6.2 amendments from the 4a spec §7)

- [ ] **Step 1: Write the E2E specs** (desktop and mobile projects, seeded user as in `tests/e2e/editing.spec.ts`):
  - Type "Buy groceries" in the add bar, Enter → toast "Added to Inbox: Buy groceries"; open Inbox → the row with "Free …"; "Schedule then" → toast "Scheduled: Buy groceries, …"; reload Week → the block is there; the Inbox no longer lists it.
  - Desktop only: drag a "Not scheduled yet" row onto Today's timeline → a block at the dropped time after reload.
  - Seed a Canvas task (fixture as in `tests/e2e/connections.spec.ts` or a direct insert with the service role in setup): Schedule from "Due from Canvas" → "Working on it …"; check it off → it leaves the list; Undo → it's back.
- [ ] **Step 2:** `pnpm test:e2e tests/e2e/tasks.spec.ts`. Expected: PASS (after Tasks 1–10, these pass without code changes; a failure is a bug to fix in the owning task's files).
- [ ] **Step 3: Update the docs** listed above.
- [ ] **Step 4:** `pnpm check && pnpm test:integration && pnpm test:e2e`. Expected: all PASS.
- [ ] **Step 5: Commit** `test(e2e): tasks and Inbox; docs for Stage 4a`.
