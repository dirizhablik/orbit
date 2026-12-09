# Stage 4b: The add bar that understands you (design)

Parent spec: `docs/superpowers/specs/2026-12-04-orbit-v1-design.md` (§8 Stage 4, "rules-based add bar
with live preview"). Follows Stage 4a (`2026-12-09-stage-4a-tasks-inbox-design.md`), merged as PR #13.

## 1. Intent

Today the add bar saves whatever you type as an Inbox task. Typing "gym on sunday" made a task called
"Gym on sunday" that Orbit then scheduled for Friday. 4b makes the add bar read what you mean: a day, a
time, a length, a due date. It shows where the thing will go while you type, both in a strip above the
bar and as a faint block on the calendar, and Enter puts it there.

**Why it matters beyond 4b.** The developer's end goal for Orbit is asking it trade-off questions
("I want to go to the party Sunday 9pm, but I have a final presentation and don't want to skip the
gym. What's the best plan?") and getting a plan drawn on the calendar that accounts for travel and
meals. That is Stages 5 (places, leave times, meals) and 6 (Ask Orbit with an LLM). 4b builds the
first, simplest version of the same pipeline, so those stages extend it instead of replacing it:

1. **Words become a draft**: what, which day, what time, how long, due when.
2. **Orbit's scheduler places the draft** against the real calendar.
3. **The student sees the proposal and confirms it.**

In 4b the draft comes from word rules and is one item. In Stage 6 an LLM writes drafts (several, with
reasons), per parent spec §7.4: "The LLM only turns text into structured drafts; Orbit's own scheduler
decides placement; the UI always shows a preview the student confirms." The word reader stays as the
fallback when Ask Orbit is off.

**Success:** the developer types "gym sunday 10am 1h", sees "Sunday · 10am to 11am · 1h" above the bar
and a dashed block on Sunday at 10am on the Week view, presses Enter, and the block is there with
Undo. "Essay due friday" goes to the Inbox with a Friday due date. "Call mom" still goes to the Inbox.

## 2. Goals, non-goals, anti-goals

**What the reader understands** (case-insensitive; the matched words are cut out and the rest is the
title):

- **Day:** "today", "tonight" (today; with no time, the search starts at 6pm), "tomorrow", a weekday
  ("sunday", "sun", "thurs"), "next sunday", a month and day ("dec 14", "december 14") and a numeric
  month/day ("12/14"). A bare weekday is its next occurrence: today if today is that day (unless a
  time was given that has already passed, which means next week's), otherwise the coming one. "Next <weekday>" is the plain weekday's date plus 7 days (on a Wednesday, "sunday" is in 4 days and "next sunday" in 11), whatever the week start. A month and day
  that has already passed this year means next year.
- **Time:** "10am", "10:30pm", "at 7" (1–7 means pm, 8–11 means am, 12 means noon), "noon",
  "midnight" (refused, see below), and a range "7-9pm" / "7pm-9pm" / "from 7 to 9pm", which also sets
  the length. A time with no day means today if it is still ahead, otherwise tomorrow.
- **Length:** "1h", "1.5h", "90 min", "45m", "for 2 hours". Without one, the 4a default: 30 minutes
  for call/email/text/reply, otherwise 60. Allowed range as in 4a: 15 minutes to 8 hours, rounded to
  15.
- **Due:** "due friday", "due dec 14", "due friday 5pm". Words after "due" set the task's due date
  (a date due, or an instant due when a time follows) instead of a day to schedule on. A due and a
  schedule day can both appear: "study for chem tomorrow 3pm due friday".
- **Filler:** "on", "at", "for", "from", "by" left dangling after the cut are dropped from the title.
  The title's first letter is capitalized, as in 4a.
- **Area:** the existing title-to-area matching (`resolveAreaId`), unchanged.
- **Question:** text ending in "?", or starting with can/could/should/would/what/how/why, or
  containing "free time" or "what should I do". (Narrower than the prototype's rule, so "do laundry
  sunday" and "will's birthday dinner fri" stay tasks; see §4.)

**Where Enter puts it:**

| The draft has | Enter | Preview text |
|---|---|---|
| A day and a time | schedules it there | "Enter to schedule" |
| A day, no time | schedules the first free slot that day (09:00–22:00, from now if today) | "First free time. Enter to schedule" |
| A time that overlaps an event | **schedules it anyway** (developer's pick, option B) | "Overlaps Lab. Enter schedules it anyway" |
| No day or time (with or without a due) | adds to the Inbox, as in 4a | "Goes to your Inbox. Add a day or a time to schedule it." |
| A day with no free slot of that length | adds to the Inbox | "No free 1h that day. Enter puts it in your Inbox." |
| A time already past today | adds to the Inbox | "That time has passed. Enter puts it in your Inbox." |
| A block that would run past midnight | adds to the Inbox | "That runs past midnight. Enter puts it in your Inbox." |
| A question | keeps the text, shows a toast | "Enter asks Orbit" |

A scheduled add creates a task and its block in one go (the 4a model: a task with a linked event).
Toast: "Scheduled: Gym, Sun 10am · Undo". Undo removes both the block and the task. An Inbox add
keeps 4a's toast, "Added to Inbox: <title> · Undo".

**The live preview:**

- **Strip above the bar** (prototype `.parse`): chips for the area (dot and name), the day (4a's day labels:
  "Today", "Tomorrow", "Sun", "Thu Dec 17"), "10am to 11am", the length, a "Due Fri" chip when
  there's a due, then the preview text. It appears once two or more characters are typed, while the
  input has focus, and hides on blur and after Enter. `aria-live="polite"`, and the input points at
  it with `aria-describedby`.
- **Ghost block on the calendar** (developer's pick): when the proposed day is on screen (Today's
  timeline, or a column of the Week grid shown), a dashed block with the title and times is drawn
  where Enter would put it, above other blocks, so an overlap is visible. It is not interactive. It
  disappears on blur, Escape, Enter, or when the text no longer schedules anything. Days not on
  screen show only the strip. The Inbox page has only the strip.
- Chips that come from reading (area, day, time, length, due) appear at once. The placement (the
  slot for a day without a time, overlaps, "no free slot") arrives from the server about a quarter
  second after typing stops; until then the strip shows the read chips with no placement text.

**Questions in 4b.** Ask Orbit is Stage 6. Enter on a question keeps the text in the bar and shows
"Ask Orbit arrives in a later stage." Nothing is sent anywhere.

**Non-goals (4b)**

- The LLM, Ask Orbit, and multi-item plans (Stage 6).
- Places, travel and leave times, meals (Stage 5).
- Effort estimates beyond the length rule, splitting work into sessions, and start-prep lead times
  (raised by the developer; a later design).
- Creating plain events (non-task) from the add bar. Everything added is a task, scheduled or not.
- Repeats ("every monday"). The text stays in the title.
- Other languages and date formats (day/month order, 24-hour "19:00").
- Editing the preview's chips by clicking them.

**Anti-goals**

- Guessing silently. Whatever the reader understood is shown before Enter; if nothing was
  understood, the preview says it goes to the Inbox.
- A preview that disagrees with what Enter does. Enter uses the slot the preview showed.
- Sending text anywhere but Orbit's own server, or logging it (privacy rules: IDs and codes only).

## 3. Approaches

**Where reading and placing happen (developer picked B):**

- **A. All in the browser.** Instant, but the page only holds the days on screen, so "gym next
  sunday" from Today has nothing to check against; it also duplicates the server's slot logic.
- **B. Read in the browser, place on the server (picked).** The word reader is pure domain code that
  runs in the browser for instant chips. About a quarter second after typing stops, a server action
  places the draft with the same slot finder and busy set as Schedule. Enter sends the text and the
  start the preview showed. In Stage 6 the LLM replaces only the reading step.
- **C. All on the server.** One place for everything, but even the chips wait on the network.

**Overlapping an event (developer picked B):** A. the prototype sends it to the Inbox; **B.** schedule
it anyway with a warning, matching drag, which already allows overlaps.

**Ghost on the calendar (developer picked yes):** yes, a dashed block when that day is on screen; no
would be the strip only, as in the prototype.

## 4. Decided

- **Reader:** a pure function in the tasks domain, `readAddText(text, { now, zone, areas })
  → AddDraft`. It never reads the clock or the machine's zone. `AddDraft` (Zod schema, shared by
  browser and server):
  - `title`, `lifeAreaId | null`, `minutes` (15–480, step 15);
  - `day: LocalDate | null`, `minute: number | null` (wall-clock minutes from midnight, local to the
    profile zone), `searchFrom: number | null` (minutes; "tonight" = 1080);
  - `due: TaskDeadline | null`;
  - `question: boolean`;
  - `matched: { day?: string; time?: string; length?: string; due?: string }` (the words that were
    cut, for tests and the strip's accessibility text).
  4a's `taskFromText` becomes the no-match case of the reader, so the Inbox add and the reader can't
  disagree on title, area or length.
- **Placement:** an application function `planAdd(actor, draft, now, deps) → AddPlan`:
  - `{ kind: "inbox" }` when the draft has no day;
  - `{ kind: "slot", start, end, overlaps: { title }[] }`;
  - `{ kind: "full" }`, `{ kind: "past" }`, `{ kind: "midnight" }`.
  It builds the busy set the way `getTaskList` does (timed, busy, not-cancelled events, series
  expanded, in the profile zone) and, for a day without a time, searches that local day only, from
  `max(now rounded up to the half hour, searchFrom, 09:00)` to 22:00, 30-minute steps. The day
  search is a new pure planning function next to `findFreeSlot` (same wall-clock and DST handling).
  `overlaps` lists the titles of busy events that overlap `[start, end)` (half-open).
- **Preview action:** `previewAddAction(draft)` validates the draft with Zod and returns the plan. It
  logs IDs and error codes only. The browser debounces it (about 250ms) and drops stale answers
  (only the answer for the latest text is shown).
- **Enter action:** `addFromBarAction({ text, start? })`. The server reads the text again with the
  same reader and the profile's zone and areas (it never trusts a draft from the
  browser). If the reading schedules something and `start` is given, it uses `start` as long as it
  falls on the read day in the profile zone and doesn't run past midnight; otherwise it plans again.
  It creates the task (with due, area and length) and, for a slot, the linked block through the 4a
  `scheduleTask` path. Returns the title, the start (or null), and one Undo that removes the block
  and then the task.
- **Through the save queue:** the Enter action rides the editor provider's queue like 4a's `addTask`,
  with the block drawn at once (as `schedule` does) and the toast built from the server's answer.
- **Ghost:** the add bar publishes the current proposal (day, start, end, title, area) through the
  editor context; Today's timeline and the Week grid draw it with the existing drag-ghost visuals
  when its day is shown. The add bar is the only writer.
- **Copy** as in §2's table. Times use `formatClock` ("10am", per the 4a ruling), day labels use 4a's
  `dayLabel`.
- **No database change.** Tasks already have `estimate_minutes`, the due columns and `events.task_id`.

### Settled after the builder check (designer's calls)

- **Question words.** The prototype also treated text starting with do/does/is/am/will/when as a
  question. In 4b a question saves nothing, so that would block ordinary tasks like "do laundry
  sunday". Those words count only when the text ends in "?".
- **"gym sunday" typed on a Sunday, no time.** The reader picks today. If today has no free slot of
  that length (from now to 22:00), the plan is "full" and Enter adds it to the Inbox with that note.
  "next sunday" is how to say next week's. The reader stays simple and the draft carries one day.
- **"due friday" typed on a Friday** means today (the end of today, a date due), the same rule as a
  bare weekday. The chip uses 4a's day labels, so it reads "Due today", "Due tomorrow", "Due Fri" or
  "Due Dec 18"; the week is never ambiguous.
- **Undo** for a scheduled add is one new combined Undo kind that deletes the block, then the task.
- **Enter before the placement arrives** sends no `start`; the server plans, and the block is drawn
  when the answer comes.
- **If creating the block fails** after the task was created (no transaction, no database change),
  the server deletes the new task and the save fails with the usual "Couldn't save" and Retry.
- **The zone in the browser.** The add bar needs the profile zone, areas and time format on every
  page, including Settings and Me, which don't load the calendar. The layout passes them to the add
  bar; it never falls back to the browser's zone or UTC.
- **"tonight 9"** means 9pm. "every <weekday>" stays in the title (repeats are a non-goal).

## 5. Left to the builder

- Exact regexes and their order, within §2's rules; a table of reader test cases is the spec for
  them.
- Where `readAddText` lives inside the tasks domain (its own file is expected).
- How the editor context carries the proposal, and how the Week grid finds the column for a day.
- The debounce mechanics (a `useDeferredValue`, a timer, or a transition), as long as stale answers
  never show.
- The strip's markup, following the prototype's `.parse` and `.pchip` styles and the 760px rules.

## 6. Testing

- **Reader (unit, table-driven):** every row of §2, including "gym on sunday" → Gym, Sunday;
  "gym sunday 10am 1h"; "at 7" → 7pm; "7-9pm" → 2 hours; "next sunday" (plain date plus 7);
  "dec 14" after Dec 14 → next year; "12/14"; "tonight" → searchFrom 18:00; "essay due friday" → due
  date, no day; "study tomorrow 3pm due friday"; a time with no day before and after now; "call mom"
  → 30 minutes, Inbox; questions; a title that is only cut words ("tomorrow 3pm") keeps a sensible
  title (the original text).
- **Time (per `.claude/rules/time.md`):** a day on the spring-forward date (2026-03-08) and the
  fall-back date (2026-11-01) in New York; a profile zone different from the browser zone; Dec 31 →
  Jan 1 for "tomorrow" and "dec 14"; "next sunday" across a month end.
- **Placement (unit):** a day with no time finds the first free half hour that day; "tonight" starts
  at 6pm; today starts from now; full day; past time; past midnight; overlaps listed and still a slot;
  half-open edges (an event ending at 10:00 doesn't overlap 10:00).
- **Enter (unit + integration):** creates the task and its block owned by the actor; Undo removes
  both; `start` from another day or past midnight is ignored and planned again; a question is
  refused without writing; RLS holds (another user can't be targeted).
- **Components:** the strip's chips and texts for each row of §2; aria-live and aria-describedby;
  the ghost appears on Today and on the right Week column and disappears on blur/Escape/Enter; stale
  preview answers are dropped.
- **E2E (desktop and mobile):** type "gym sunday 10am 1h", see the strip and (desktop, Week) the ghost,
  press Enter, the block is on Sunday after reload, Undo removes it; "essay due friday" lands in the
  Inbox with "Due Fri"; a question shows the later-stage toast and keeps the text.

## 7. Amendments to the parent spec

- §8 Stage 4: the add bar creates tasks only; plain events from the add bar are not in v1's Stage 4.
- Add bar section: the live preview also draws the proposed block on the calendar when its day is
  shown. A typed time that overlaps an event is scheduled anyway, with an "Overlaps …" warning in
  the preview.
