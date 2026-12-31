# Stage 7c: Ask Orbit that uses AI properly

Status: written 2026-12-29 from the developer's answers the same day; builder-checked; awaiting the
developer's approval.

## Why

This is redesign project 3 of 4 (agreed 2026-12-17: Orbit should be less tailored to one person and
less hardcoded). Today Ask Orbit reads a question with its own rules first and only asks the AI when the
rules can't. Even then the AI may only fill in one of five fixed forms (free time, should I, fit
something new, plan my day, week recap), and it sees only the question, the date and the area names.
So:

- "Skip yoga or the party?" picks one of the two instead of comparing them.
- "Plan my week" plans one day. "Should I start a new job?" gets a weekly time slot.
- A follow-up ("what about Sunday instead?") starts from zero.
- There is no way to say "I don't know" or to ask back.

The developer (2026-12-17): "users are definitely gonna ask more complex questions". The end goal
(2026-12-09): ask "I want to go to the party Sunday 9pm but I also have a final presentation and don't
want to skip gym. Should I go, what's the best plan?" and get a plan on the calendar that accounts for
travel and meals.

**The developer's decision (2026-12-29):** when the user asks, the AI may see their upcoming events
(titles, times and areas) along with the question. This reverses 6b's "never titles" for Ask Orbit
only. It applies only when the user asks and only with the AI switch on. Sorting events into areas stays
local (6b).

## Goals

1. **Any question gets a real answer.** With AI on, the AI reads every typed question first and answers
   in its own words from the user's actual schedule, tasks and routine.
2. **Follow-ups work.** Ask Orbit is a conversation while its sheet is open: "what about Sunday
   instead?" continues the last answer.
3. **It can compare and plan across days.** "Party or presentation prep?", "plan my week" and "when
   should I study for the final?" get answers that weigh the options and can span the two weeks ahead.
4. **It says when it doesn't know, or asks back.** When the question is unclear or needs something only
   the user knows, it asks one short question instead of guessing.
5. **Changes stay proposals.** Anything the AI suggests (add, move or skip an event, schedule a task, add
   a task, start a habit) is a preview. Orbit's own code checks it, it shows on the calendar, and the user
   taps to apply, with Undo. Rule kept from 4b: **the AI suggests, Orbit checks, the user decides.**
6. **Without AI nothing gets worse.** With the switch off, no key, a failed call or the daily cap reached,
   today's five rule-based answers work as now.

## Non-goals

- Saving conversations. A conversation lives in the open sheet only and is gone when it closes.
- Streaming the reply word by word. The sheet shows a waiting state, then the whole answer.
- AI that acts without a tap, or AI notices Orbit raises on its own (Today's notices stay rule-based).
- AI sorting events into areas (stays local, 6b).
- Defaults for people who aren't students (project 4).
- Voice input.
- Changing the free-time picker (slot and mood chips). It stays rule-based: it isn't a question.

## Anti-goals

- **The AI writes to the calendar.** Only the user's tap writes, through the existing apply actions.
- **The AI makes things up.** It can refer only to events and tasks in what it was sent, by the short ids
  it was given. A proposal with an unknown id, a time in the past, an overlap or a broken time is never
  shown as a tap.
- **More data leaves than the list below.** No notes, descriptions, attendees, emails, locations or
  addresses, People names, database ids, tokens or Canvas links.
- **Silent limits.** The AI is told how far ahead it can see. When a question reaches past that, the
  answer says so ("I can see the next two weeks"). If a list is shortened to fit, the AI is told how many
  items were left out.
- **Personal text in logs.** Logs carry outcome, counts, latency and error codes only, never the question,
  the reply or any title (privacy rules).

## Approaches

1. **One call with a snapshot (chosen, Claude's call; the developer handed over the how).** For each
   question Orbit builds a compact snapshot of the user's next two weeks (events, open tasks, routine,
   habits, this week's hours per area, and the free stretches Orbit itself computes) and sends it with
   the conversation. The AI replies once with JSON: its message and a list of proposals. Orbit checks the
   proposals and turns the valid ones into the answer cards it already has. One round trip keeps the wait
   and the cost predictable, and a fake model makes it easy to test.
2. **Tool calling.** The AI asks Orbit for what it needs ("events between", "free time on", "check this
   plan") over several round trips. It's more flexible for far-off dates, but each answer takes several
   calls (slower, harder to cap and test), and the same data leaves anyway.
3. **Keep the five forms and add more.** The AI picks from a longer list of intents. It's cheap, but it
   keeps the hardcoding this project exists to remove, and it can't compare options or follow up.

## Design

### Who answers

- **AI on and available** (switch on, server configured, under the daily cap): every question typed in
  the sheet, the add bar's questions and the chips go to the AI. The rules don't read the question first.
  One exception (Claude's call, from the builder check): the "What should I do with my free time?" chip
  keeps going to the rules, because its answer is the only way into the free-time picker.
- **AI call fails** (timeout, provider error, invalid reply): the rules answer as today, under one line:
  "Orbit's AI didn't answer, so here's the built-in answer." The message is Orbit's own wording.
- **AI off, not configured or capped:** today's behaviour exactly, including "I can't answer that yet. Try
  one of these:". When capped, the answer adds "You've used today's AI questions." once.
- The cap stays `AI_DAILY_CAP` (50 per user per local day), counted from the suggestion log as now. A
  failed AI call still counts (it is logged as `ai`, as now), so a broken provider can't be retried
  without limit (Claude's call).

### What the AI is sent

Built fresh for every question, so changes applied a moment ago are in it.

- **The conversation:** the user's turns and the AI's earlier messages (text only), the newest 10 turns.
  Each user turn is at most 500 characters (as now). Earlier proposals aren't resent as data; their text
  is part of the AI's earlier message. A built-in (rules) answer goes back only as the fixed text
  "(Orbit's built-in answer)": its text can name People and when they were last seen.
- **Now:** the local date, weekday, time and IANA zone, the clock style (12h/24h) and the week start.
- **Window:** from the start of the current week (so "how's my week going" has this week's past days)
  through 14 days after today, in the user's zone. The window is stated in the snapshot.
- **Events in the window,** each with a short id (`e1`, `e2`, …): title, local start and end (or all-day
  date), area names (main first), whether it is from Orbit or imported from Google or Canvas, and
  whether it is a basic (meal, walk, sleep). Done or past events are marked as past.
- **Open tasks,** each with a short id (`t1`, …): title, due date (if any), estimate in minutes, area name,
  and whether it already has a block.
- **Routine:** up and bed times, meal times, "no heavy work after".
- **Habits:** name, times per week, how many done this week.
- **This week's hours per area** and the usual week (the numbers Me shows).
- **Free stretches** in the window, as Orbit's planners compute them (busy events, placed meals and
  walks, sleep and the user's off time all count as busy). The AI should place things inside these.
- **Area names** (active areas only).

Not sent: notes or descriptions, attendees, emails, locations or addresses, travel details, People names
or their "last seen", database ids, Canvas links, tokens. Titles are sent as written, including any names
in them: Orbit doesn't strip names. That follows from the developer's decision to send titles, and
stripping would break "can I go to Sam's party?" (Claude's call, stated in Settings). Short ids are mapped back to real ones on the
server, for this one request only.

### What the AI replies

One JSON object, validated with Zod at the adapter (whatever the provider):

- `message`: the answer text, 1–2000 characters, shown as plain text (no HTML, no markdown rendering
  beyond line breaks).
- `proposals`: 0 to `MAX_TAP_WRITES` (20) items, each one of:
  - `add_event`: title, local start and end, area name or null.
  - `move_event`: event id, new local start and end.
  - `skip_event`: event id, and an optional follow-up task title.
  - `schedule_task`: task id, local start (Orbit sets the length from the estimate, as now).
  - `add_task`: title, area name or null.
  - `start_habit`: title, area name, times per week (1–14).
- `asks`: true when the message is a question back to the user and there are no proposals.

Orbit forgives the slips models commonly make rather than falling back to the rules: a missing `asks`
is false, missing `proposals` are none, a message past 2000 characters is clipped (at a line end where
one is in reach), only the first 50 proposals are checked (the rest count as dropped), and a missing
nullable field (`area`, a follow-up) is null.

The system prompt is fixed text and carries no user data. It tells the model: answer from the snapshot
only; refer to events and tasks only by their ids; put new things inside free stretches; respect the
routine (meals, sleep, no heavy work late); compare options when asked to choose and say why; ask one
short question when the request is unclear; say plainly when something is outside the window or not in
the data; never claim a change was made (the user applies it).

### How Orbit checks proposals

Pure domain functions, given the snapshot's id map and the busy ranges, with a fixed clock:

- Ids must exist in this request's snapshot, and the kind must fit the item (a task id for
  `schedule_task`, an event id for `move_event` and `skip_event`). Otherwise the proposal is dropped.
- Local times are read in the user's zone (a nonexistent spring-forward time or an ambiguous fall-back
  time follows the existing `wallTimeToInstant` rule). Start is before end, both are in the future and
  inside the window.
- A new or moved block must not overlap anything busy, half-open `[start, end)`. Busy means events,
  placed meals and walks, sleep and off time, other proposals in the same answer, and the travel the
  existing planners already account for. Items the same answer moves or skips stop counting as busy at
  their old time.
- `skip_event` and `move_event` follow the same rules the existing should-I and editor actions use for
  imported events and series occurrences (a single occurrence of a series is changed, not the series).
- Area names must match one of the user's active areas (case-insensitive). An unknown name becomes no
  area rather than a dropped proposal.
- A proposal that fails a check is not tappable. It appears under the answer's "Doesn't fit" list with
  Orbit's own reason ("Gym at 6:00pm: overlaps dinner"). Orbit doesn't move it somewhere else on its own,
  because the card would no longer match what the AI said.

**Proposals that need each other** (Claude's call, from the builder check). Each proposal is checked
twice: alone, against the calendar as it is, and together with the rest of the answer. One that fits
alone is its own tap. One that fits only because another proposal moves or skips something (Study at 6pm
fits only once Gym moves out) names what it needs ("Also moves Gym") and its tap applies it together with
those proposals, as one batch with one Undo. Once those are applied on their own, it becomes a plain tap.
When the toast's Undo takes a batch back, its cards are offered again, so a card that needed one of them
takes it along again. So a single tap never lands on top of something Orbit didn't check.

Valid proposals become the existing `AssistantAction` kinds (`add_event`, `edit_event`, `cancel_event`,
`schedule_task`, `add_task`, `create_habit`) and use the existing apply and Undo paths. When there are
two or more, an "Apply all" tap applies them as one batch with one Undo. The batch action's limit of 20
counts writes, not cards: a skip with a follow-up task is two writes. An answer whose valid proposals
need more than 20 writes keeps the first ones that fit and lists the rest under "Doesn't fit" with
"Too many changes for one tap; ask again for the rest" (Claude's call).

### The sheet

- Ask Orbit's sheet already keeps a list of questions and answers. It becomes a conversation: each new
  question sends the earlier turns along. Closing the sheet clears it. A "New conversation" button
  clears it without closing.
- Each AI answer shows its message, its proposal cards (each tap previews and applies as today), "Apply
  all" when there are two or more, and the "Doesn't fit" list. Only the newest answer's cards apply:
  once a follow-up comes, an older AI answer's cards show as text with "Ask again to use this plan.",
  because they were checked against a calendar that may have changed since.
- **Previews on the calendar for every answer,** not just plan-my-day: the newest answer's add, move
  and schedule proposals not yet applied show as ghost blocks on Today and Week while the sheet is open.
  A move shows the ghost at the new time.
- While waiting, the sheet shows "Thinking…" and the question input stays usable for the next question
  only after the answer arrives. One ask at a time: a chip, the add bar's question or the picker while
  one waits is ignored.
- The chips under the input stay, so first-time users have something to tap.

### Settings → Data and privacy

The "Use AI for Ask Orbit" switch (default off) keeps its place. Its text changes to say what is sent:
"When you ask, Orbit sends your question, your conversation so far, and this week and the next two
(event and task titles, times and areas, your routine, habits and hours per area) to <AI_PROVIDER_NAME>.
Titles go as you wrote them, so a name in a title like "Dinner with Sam" goes too. Notes, places,
attendees and your People list are never sent." plus "It isn't used to train models." only when `AI_NO_TRAINING` is true.
Off: "Ask Orbit still answers the questions it knows, without AI."

### Logging

Per question: outcome (`ai`, `ai_failed`, `rules`, `capped`), latency, the number of proposals sent,
valid and dropped, the snapshot's item counts, and provider error codes. Never text. The suggestion log
row stays as now so the cap keeps working.

## Constraints

- Privacy and security rules (`.claude/rules/privacy-security.md`): server-only AI config, never
  `NEXT_PUBLIC_`; the user's own data only (actor checks plus RLS as now); no personal text in logs or
  telemetry.
- Architecture rules: domain stays pure (snapshot building, id mapping, proposal checks are domain
  functions given data and a clock); the AI port is in the `assistant` application layer; the adapter
  stays in `src/infrastructure/ai/` on plain `fetch`, OpenAI-compatible, no SDK.
- Time rules: local wall times in the user's IANA zone; tests cover DST transitions, the end of month and
  year, and a user zone different from the server's; half-open overlap checks.
- A proposal never changes approved data until the user taps it (time rules: proposals vs approved).
- Never run `db:reset`. No Claude attribution in commits.

## Testing

- **Domain:** proposals that need each other (alone vs together, the dependent tap applies both, a
  plain tap once the needed one is applied); the 20-write limit with skips that add a follow-up task.
  Snapshot building (window edges, DST week, a zone unlike the server's, what is and isn't
  included), id mapping, every proposal check (unknown id, wrong kind, past, outside the window,
  overlap with an event, a meal, sleep and another proposal, a moved item's old time freed, unknown area
  name).
- **Application:** with a fake `LanguageModel`: AI first when on, rules when off, capped, or on a failed
  call; follow-up turns are passed along and trimmed to 10; nothing outside the allowed list is in the
  model's input (assert on the exact input).
- **Adapter:** mocked `fetch`: a good reply, missing optional fields, invalid JSON, a wrong shape, a
  timeout, an HTTP error. The key, question and reply never appear in thrown errors or logs.
- **Components:** the conversation, "New conversation", "Thinking…", proposal cards, "Apply all", the
  "Doesn't fit" list, ghost previews for every answer.
- **End to end:** a local fake AI server in `tests/e2e/fixtures/` (like the Canvas feed fixture) that
  returns canned replies, so e2e never calls a real provider: ask, follow up, apply all, Undo.
- **A manual quality check (not in CI):** a script that runs about ten questions against the configured
  model with a made-up calendar (never real data), including the developer's own: the party vs
  presentation vs gym question, "what should I do this week since I'm pretty free", "plan my week",
  "should I start a new job?". The developer reads the answers before merge.

## Left to the builder

- The exact JSON schema mechanism (`response_format` json_schema where the provider supports it, else
  json_object) as long as the reply is Zod-validated.
- How the snapshot is serialized (compact lines or JSON) and the system prompt wording, within the rules
  above.
- If the snapshot is very large, how to shorten it (for example, past days of this week first), as long
  as the AI is told what was left out.
- The time-out for the AI call (today's adapter has one; a longer one is fine for the bigger reply).
- How the old `parseRequest` port is retired or kept for the rules' fallback.
