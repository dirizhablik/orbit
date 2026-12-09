# Stage 4a: Tasks and Inbox (design)

Approved parent: `2026-12-04-orbit-v1-design.md` §8 Stage 4. This document gives the detail for the first half of Stage 4 and amends two lines of the parent (see §7).

## 1. Intent

Through Stage 3, Orbit shows your week and lets you edit it, but only things that already have a time. Stage 4 lets you plan the week in Orbit: you jot down things you need to do, and Orbit helps you find them a time.

**Success:** the developer types "Buy groceries" and "Email Prof. Okafor", sees each in the Inbox with a free slot Orbit found ("Free Thu 9:00am"), and taps Schedule. Or they drag the item onto Today or Week, or block time for a Canvas problem set. At the end of the day, they check things off.

## 2. Split

Stage 4 ships in two branches, as the developer chose:

- **4a (this design):** tasks, one "needs a time" list shown in the Inbox tab, Today's side column and Week's tray; suggested slots; Schedule; drag from the list onto the calendar; scheduling time for Canvas assignments; checking tasks off; a minimal add bar (Enter adds the text to the Inbox).
- **4b (later):** the rules-based add bar parser ("gym sunday 10am 1h") with the live preview, scheduling straight from the add bar, and the "Enter asks Orbit" path for questions.

## 3. Goals, non-goals, anti-goals

**One list, shown in three places (developer's pick, §4).** The list is every open Orbit task that has no block on the calendar. Its order is "most urgent first": overdue, then by due date, then those without a due date, newest first.

- **Inbox tab:** the whole list. Each row has:
  - a check-off circle;
  - the area dot, the title and the length ("45 min");
  - the due date if it has one ("Due Fri", red "Overdue" when past);
  - the suggested slot ("Free Thu 9:00am", or "No free slot in 2 weeks");
  - a "Schedule then" button that puts it in that slot.

  The page subtitle reads "Things you added without a time. Orbit suggests one for each." Empty: "Nothing waiting. Anything you add without a time lands here."
- **Today, side column:** "Not scheduled yet", the same list, with the hint "Drag into a free slot, or press Schedule to take the first one that fits." Each row has a grip, the area dot, the title, the length and a Schedule button. It sits between the panel area and "Due from Canvas", as in the prototype. Empty: "Everything has a time."
- **Week, tray above the grid:** "Needs a time, drag onto a day:" followed by one chip per item (grip, dot, title, length). Empty: "Everything in your Inbox has a time."
- **Tab badge:** the Inbox tab shows the list's count when it's not zero.

**Suggested slot and Schedule.**
- A slot is the first start, from now (rounded up to the next half hour), on a half hour between 9:00am and 10:00pm local time, where the task's length fits without overlapping a busy timed event. The search covers 14 days, today included.
- Only timed, busy, not-cancelled events block a slot. Series are expanded first. All-day events and events marked free don't block.
- On the Inbox tab, slots are assigned in list order, and each assigned slot counts as busy for the rows below it, so two rows never suggest the same time.
- Amended after review: slots go to Orbit and Canvas tasks in one urgency order (soonest due first, undated last), so a Canvas task due tomorrow gets time before an undated task. A Canvas task already past due gets no slot: the feed can't say whether it was submitted, no list shows it, and it would otherwise take the first free hours.
- "Schedule" (Today) and "Schedule then" (Inbox) place the task at the slot the row showed. Toast: "Scheduled: Buy groceries, Thu 9:00am · Undo". Undo removes the block and the task is back in the list.

**Drag from the list.**
- Today's rows and Week's chips can be dragged onto the timeline. A ghost of the task's length follows the pointer, snapping to 15 minutes, like a 3c-2 move. Dropping makes the block there. This works on touch, through the same pointer gesture as 3c-2, not HTML5 drag-and-drop.
- Dropping where the block would cross midnight is refused, with the toast "That runs past midnight." Dropping on top of another event is allowed. Orbit doesn't refuse overlaps anywhere else either.
- Keyboard and phone users schedule with the buttons. Drag is a shortcut, never the only way.

**A scheduled task.**
- Scheduling creates a normal Orbit event linked to the task: title, area and length from the task, in the profile zone. From then on it's an event: it can be dragged, resized and edited with every Stage 3 tool. Editing the block's title doesn't rename the task.
- Its card adds a **Done** check. Its Delete button reads **Unschedule**. Unscheduling deletes the block, the task returns to the list, and the toast reads "Back in your Inbox · Undo" ("Unscheduled · Undo" when the task is done). The Repeats and All day controls are hidden: one task, one timed block (the server refuses an all-day timing for a task's block too). Unchecking Done toasts "Not done: Buy groceries · Undo".
- A done task's block stays on the calendar as a record, with a check and a muted title.
- **Missed tasks:** a task whose block has ended without being checked off comes back to the list, with "Was planned Tue 3:00pm" under its title. Its old block stays where it was, as a record. Scheduling it again moves that block to the new time instead of making a second one. Designer's call, see §5.

**Canvas assignments ("Due from Canvas").**
- Each row gets a check-off circle, a grip and a Schedule button. Scheduling blocks time to work on it, 60 minutes by default or the task's length if set. Afterwards the row reads "Working on it Thu 3:00pm" and loses its Schedule button and grip.
- Checking it off marks it done. It leaves the Due list and Week's Due row, with "Done · Undo". Spec §7.3: the feed carries no submission status, so done is the student's own check-off.
- Canvas tasks don't join the Inbox list. They keep their own section, as in the prototype.

**Check off.**
- Checking a task off sets it done, removes it from its list, and shows "Done: Buy groceries · Undo". Undo makes it open again.

**Task card.**
- Clicking a row in any of the three places, or a Due item, opens a small card. It uses the same shell and the same save-on-close rule as the event card.
- Fields: title, area, length (15 minutes to 8 hours, in 15-minute steps), and an optional due date. Canvas tasks show their due date read-only, with their course.
- Delete removes the task, with "Task deleted · Undo". A task with a block can't be deleted from here; unschedule it first. Canvas tasks can't be deleted; they can be checked off.

**Minimal add bar (4a).**
- Enter adds the text as a new Orbit task:
  - The title is the text, trimmed, with the first letter capitalized.
  - The area comes from the existing title rules.
  - The length is 30 minutes if the text has call, email, text or reply; otherwise 60.
- Toast: "Added to Inbox: Buy groceries · Undo". There's no parsing of days or times yet; that's 4b.

**Non-goals (4a)**
- Parsing days, times and lengths in the add bar, the live preview, and questions (4b).
- "Ideas for later" on the Inbox tab, and "Would it fit?" (Stage 6, Ask Orbit).
- Slots that avoid meals and walks: autopilot basics are Stage 5. Until then, a suggested slot can land on your usual lunch.
- `suggestion_log`: nothing in 4a is dismissed, so there's no outcome to learn from yet. It arrives with From Orbit notices (Stage 5).
- Subtasks, priorities, statuses beyond open/done, and time tracking. The domain `Task` has these; 4a uses only todo and done.
- Recurring tasks.
- Splitting a task across several blocks.

**Anti-goals**
- A task that silently disappears. Every task is open in a list, scheduled on the calendar, done, or deleted with Undo.
- A second list to triage. There's one list, shown in three places.
- Any write to Google or Canvas.
- Task titles in logs.

## 4. Approaches

**The list (developer picked 1):**
1. One list, shown in the Inbox tab, Today's side column and Week's tray. **Chosen:** nothing can get lost between lists, and there's no sorting chore.
2. Two stages: the Inbox is unsorted capture, and you move an item to "Not scheduled yet" when you mean to do it this week. That means more sorting for the student, and the parent's "never a swamp" rule argues against it.

**Where a scheduled task's time lives (one sensible way):**
1. The task links to a normal Orbit event. **Chosen:** every Stage 3 tool works on it for free: drag, resize, edit, Undo, time zones.
2. The task holds its own start and end and draws its own block. Rejected: it would rebuild all of Stage 3's editing for a second kind of block.

## 5. Decided

- **Link direction:** `events.task_id uuid null`, with a foreign key to `tasks (owner_id, id)` `on delete set null`, and a unique index on `task_id` where it's not null (one block per task).
  - This amends the parent §6.2's `tasks.event_id`. With the link on the event, 3c-1's Undo of a delete (`restore_event`) re-inserts the event with its `task_id`, and the task is re-linked with no extra code.
  - `restore_event` and `RestorableEvent` must carry `task_id`.
  - A task whose event is deleted is unscheduled by definition.
- **No inbox flag.** "Needs a time" is derived: `source = 'orbit'`, open, and no linked event (or, for a missed task, a linked event that ended while the task was still open).
  - This amends the parent §6.2's "inbox flag".
- **Tasks table:** a new migration adds `estimate_minutes int null check (estimate_minutes between 15 and 480)`.
  - A null length means 60 minutes, for Canvas tasks.
  - The migration adds `unique (owner_id, id)` on `tasks`, so the composite foreign key has a target.
  - Column grants follow the Stage 1 carry-over: revoke the table-wide `update` from `authenticated`, then grant back only `title`, `life_area_id`, `estimate_minutes`, `due_at`, `due_date`, `due_time_zone`, `status` and `completed_at`. Sync's upsert writes `title` and the due columns, which stay in the list.
  - Inserts stay table-wide. `tasks_source_consistent` already keeps an Orbit task's source columns empty, and RLS ties every row to its owner. The add-task action always writes `source = 'orbit'`.
  - Canvas sync upserts each assignment's title and due on every run (`taskToRow`), so those two follow Canvas. The card shows them read-only on Canvas tasks. Status, area and length are never in the upsert, so done, area and length survive a sync.
- **Done:** status `done` with `completed_at = now`; Undo sets `todo` and clears it. This is the domain's `transitionTask`.
- **Missed (designer's call):** a task comes back to the list when its block has ended and the task is still open. The row says "Was planned <day> <time>".
  - Scheduling it again updates that event's start and end. The link stays, and there's still one block per task. The missed block's old time is gone; accepted.
  - Without this rule, a task scheduled for yesterday and not done would vanish from every list. That breaks the first anti-goal.
- **Slot finder:** pure domain `findFreeSlot` (in `planning`), given busy intervals, the length, now, the zone, the window (09:00–22:00), a 30-minute step and 14 days. It works in local wall-clock time in the profile zone, so it's DST-safe. The Inbox list assigns slots greedily through it.
  - The server computes suggestions when the page loads.
  - Schedule sends the shown start back, and the server creates the event at exactly that start. It doesn't check again: the student saw the slot.
- **Today's Schedule** uses the same 14-day search, from now. When today is full, the toast names the day ("Scheduled: …, Tomorrow 9:00am"). The prototype's "No free slot today" message is replaced, because the Inbox already looks past today.
- **Actions:** server actions per operation: add task, update task, delete task, set done, schedule (task id + start), and unschedule (the event delete). Each one:
  - resolves the actor;
  - checks ownership in the application layer;
  - is enforced again by RLS.

  Undo uses the existing toast and Undo pattern.
- **Layers:** new `src/modules/tasks/application/` use cases. The existing `TaskRepository` port gets the fields it needs; the builder may reshape it. Components call server actions only.
- **Area colors:** a task's dot uses its area. A Canvas task's area is resolved as Due items already are.

### Settled after the builder check (designer's calls)

- **Missed applies to Canvas too.** If a Canvas work block ends while the task is still open, the row drops "Working on it" and shows "Was planned Thu 3:00pm". It gets its grip and Schedule button back, and scheduling it moves the old block, as for Orbit tasks.
- **Canvas deletes a task from the feed.** Sync's `deleteUpcomingMissing` keeps deleting it. A linked work block stays as a plain event (`on delete set null`), and the student can delete it. Sync isn't changed.
- **Undo:**
  - Undo of Schedule deletes the new block. For a missed task, whose block was moved, Undo moves the block back to its old time instead.
  - Undo covers the last operation only, so an unschedule is never undone after a newer reschedule.
  - If a restore still hits the unique `task_id`, the toast reads "Couldn't undo" and nothing changes.
- **One task shape.** The domain `Task` is reshaped to what the table holds:
  - id, owner, title, area, length, due, status, completed at, source, and calendar source and external id for Canvas tasks;
  - plus, when it has a block, that block's id, start and end, read through the link.

  `notes`, `priority`, `spentMinutes` and `parentTaskId` are removed, along with their tests; nothing uses them. Sync's `StoredTask` is folded into it or maps to it; the builder chooses.
- **Busy set** for slots is every event in Orbit, imported ones included (since 3b they're all Orbit events), with series expanded over the 14 days. That's the same expansion `buildCalendar` already does for a two-week range.
- **One server computation** assigns slots greedily over the whole list. Today's Schedule, the Inbox's "Schedule then" and the order everywhere use it, so no two rows share a slot on any surface.
- **Statuses:** open means `isOpenTask` (todo, in progress, blocked). Done and cancelled are closed. 4a writes only todo and done.

## 6. Left to the builder

- Card layout and the exact list row markup, following `docs/design/prototype.html`.
- How the drag ghost shares 3c-2's geometry and gesture code.
- How many tray chips show before a "+N more" link to the Inbox.
- Action and file names, and whether the list is loaded in `data.ts` or a new loader.
- Exact done styling on a block.

## 7. Amendments to the parent spec

- §6.2 `tasks`: "scheduled `event_id` when placed, inbox flag" becomes "`events.task_id` links a task's one block; 'needs a time' is derived (no inbox flag); `estimate_minutes`".
- §6.2 `suggestion_log` starts in Stage 5, not 4.

## 8. Testing

- **Unit (domain):**
  - `findFreeSlot`:
    - first fit;
    - skips busy and accepts all-day and free events;
    - rounds now up to the half hour;
    - the window edges (a 60-minute task can't start at 21:30);
    - nothing in 14 days;
    - spring-forward and fall-back days;
    - a profile zone different from the server's.
  - Greedy assignment never repeats a slot.
  - List order: overdue, then due, then newest.
  - Missed detection.
  - Default length from the add text.
- **Unit (application):**
  - add, update, delete, done and Undo;
  - schedule creates a linked event;
  - scheduling a missed task moves its block;
  - unschedule returns it to the list;
  - Undo of unschedule re-links;
  - another user's task is refused;
  - a Canvas task can't be deleted.
- **Integration:**
  - RLS: owner B can't read or update A's tasks or link an event to A's task;
  - column grants;
  - the `estimate_minutes` check;
  - the unique `task_id`;
  - `restore_event` carries `task_id`;
  - deleting a task nulls its event's link.
- **Component:**
  - Inbox rows with slots, and Schedule then;
  - Today's list with Schedule;
  - check-off and Undo;
  - the task card saves on close;
  - a task block's card shows Done and Unschedule;
  - the Canvas row shows "Working on it".
- **E2E:**
  - add "Buy groceries" from the add bar, see it in the Inbox, Schedule then, see it on Week after reload;
  - drag a Today row onto the timeline;
  - schedule a Canvas assignment, check it off, Undo.
- **Time:** a slot search across the DST change (2026-11-01), and a viewer zone different from the server zone.
