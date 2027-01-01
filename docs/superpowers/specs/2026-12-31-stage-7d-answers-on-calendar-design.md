# Stage 7d: Ask Orbit's answers on the calendar, and a chat that stays

Date: 2026-12-31. Branch: `stage-7d/answers-on-calendar`. Follows Stage 7c (AI-first Ask Orbit, PR #26).

## Why

The developer imagines Ask Orbit as someone they talk to about their day: "here's my plan for today,
optimize it". Two things stand in the way after 7c.

1. **Answers are text, not a picture.** 7c already draws a proposed change as a faint ghost on the
   calendar, but in practice nobody sees it. Screenshots on 2026-12-31 (test calendar, fake AI,
   "plan my saturday") showed:
   - Laptop: the 440px Ask panel sits on top of Saturday and Sunday, exactly where both ghosts were.
   - Phone: the panel covers the bottom half; the calendar doesn't go to the changed day; a new
     Study ghost is drawn on top of Gym, whose labels overlap into a jumble; nothing shows Gym leaving
     3pm, and its new 9am spot is scrolled out of view.
   In the developer's words, seeing blocks move is "much easier and more satisfying" than reading
   text in a side chat.
2. **The chat is lost** when the panel closes, the page reloads or the device changes. The developer
   wants to continue a conversation later, and check what they told Orbit.

A tradeoff question (party vs presentation) is best answered by showing each option on the calendar,
so 7d also adds **versions**: two or three plans to flip between.

## Goals

- The changes an answer proposes are visible on the calendar without scrolling, moving the panel, or
  navigating, on a phone and on a laptop.
- Every kind of change reads at a glance: a new block, a moved block (from → to), a deleted block.
- A real choice comes back as up to three plans, each shown on the calendar with one tap.
- One conversation, saved to the account, that reopens where it was left on any device, and is only
  ever deleted by the person.
- Something the person mentions in passing ("and I need to call mom") is offered as a task, so it
  doesn't live only in the chat.

## Non-goals

- Voice mode (the next stage).
- Removing meetings cancelled in Google from Orbit (sync ignores Google cancels today; later stage).
- A hidden-events list. Deleting Orbit's copy of an imported event already hides it (7c, 5497f3a).
- Several separate conversations (see Approaches).
- The AI remembering old conversations ("what did I say about my exam last week?").

## Anti-goals (would make this a failure even if it works)

- A stale plan landing on today's calendar. A proposal is only tappable while it was checked against
  the calendar as it is now.
- Orbit changing the calendar without a tap. Previews stay previews until Apply (time rule: a proposed
  change never mutates approved data until the user accepts it).
- A cluttered calendar: ghosts stacked unreadably, or every answer covering the day in ghosts.
- The AI slowly filling up with months of chat: slower, costlier, and confused by plans that no longer
  exist.

## Constraints

- Orbit's rules: owner + RLS on every row; account deletion removes the chat; no personal content in
  logs (ids, counts, codes only); the chat is included in the account export.
- What is sent to the AI does not change from 7c except: history may now come from the saved chat
  (still at most 20 messages, built-in answers still sent as the placeholder, never their text).
  The Settings copy stays accurate; update it only if what is sent changes.
- 7c's checks (`checkProposals`) still gate every proposal, per plan.
- The 50 AI questions a day cap and the 25 s timeout stay.
- Prototype `docs/design/prototype.html` and `preview-daily.html` stay the visual reference: warm gray
  page, quiet chrome, the calendar is the hero.

## Approaches

### The chat: one thread or many (decided by the developer)

- **A. One running chat (chosen).** Ask Orbit is always the same thread. Orbit has one topic, the
  person's schedule, so splitting it into chats splits one life into folders. Matches "talk to it
  about my day, continue later".
- B. Separate chats with a history list (like ChatGPT). Tidier by topic, but a list to manage, and
  rarely needed when every chat is about the same calendar. I proposed B first; the developer pushed
  back and was right.

### Where the AI's history comes from (my call)

- **Server reads it from the saved chat (chosen).** The server loads the latest turns itself; the
  client no longer sends `history`. One source of truth, and the client can't shape what the AI reads.
- Client keeps sending history (7c). Simpler, but two copies of the conversation that can disagree.

### Showing the plan on a phone (my call)

- **The sheet collapses to a bar (chosen).** When an answer with changes arrives, the sheet shrinks
  to a bar at the bottom ("2 changes · Apply all") and the whole day is visible. Tapping the bar opens
  the chat again.
- Split screen (calendar top half, chat bottom half). Too little of either on a phone.

### Versions (my call)

- **All plans in one AI reply (chosen).** The reply gains `plans`: up to three, each with a short
  name and its own proposals. One call, one cost, and the AI weighs the options together.
- One AI call per plan. Three times the cost and wait, and plans that don't know about each other.

## The design

### 1. The calendar shows the plan

- When an answer arrives whose (current) plan has at least one change with a time, the calendar goes
  to the earliest changed day: the Day/Today view shows that day, the Week view shows that week. The
  Month view stays, highlighting the days that change. Going there is a normal navigation, so Back
  returns.
- **Asked from a page that isn't the calendar** (Me, Inbox, Areas, Settings): Orbit goes to the
  calendar, the changed day on a phone and its week on a laptop. The plan is the point of the answer,
  and the calendar is where it shows. (My call.)
- If the earliest change is already on screen, the calendar doesn't move; it scrolls the day's
  timeline so the first changed block is visible.
- **Laptop (wider than 760px):** while the panel is open, the calendar area narrows by the panel's
  width instead of sitting under it. All seven days stay visible.
- **Phone (760px and narrower):** when an answer with changes arrives, the sheet collapses to a bar:
  the plan's name if there are versions, "N changes", and "Apply all". Tapping the bar (outside its
  buttons) expands the sheet. Asking again expands it. An answer without changes keeps the sheet open.

### 2. Previews you can read

- A new block: the ghost shows its title, its time, and its area colour (7c shows only an outline).
- A moved event: its current spot fades with a line through the title; the new spot shows the ghost
  with a small "moved from 3pm" line. If old and new are on different days, each day shows its half.
- A deleted event (skip): it fades with a line through the title.
- Ghosts join the day's normal overlap layout, so a ghost and the event it overlaps sit side by side
  instead of on top of each other.
- Once a card is applied, its ghost becomes the real block (7c behaviour). Once one choice in a row
  is taken, the other choices lose their ghosts (7c behaviour).

### 3. Versions

- The AI reply gains an optional `plans` field: at most three `{ "name": string (1–40 characters),
  "proposals": [...] }`. When `plans` is present, top-level `proposals` is ignored. One plan is the
  same as no versions.
- The AI is told to offer versions only when the question is a real choice between different days
  (go or don't go; this or that), and to name each plan by what it chooses ("Go to the party",
  "Stay in and rehearse"). A plain request ("plan my week") gets one plan.
- Each plan is checked on its own with `checkProposals`, against the current calendar. The 20-write
  cap is per plan.
- The answer shows tabs with the plan names above its cards. The selected tab decides which cards
  show and which ghosts are on the calendar. The first plan is selected.
- Applying a card or "Apply all" works on the selected plan only. Once anything from one plan is
  applied, the other tabs are disabled ("You picked <name>"), and Undo of everything from that plan
  re-enables them (same mechanism as 7c's Undo clearing applied marks).
- On the phone's collapsed bar, the plan name is a small switcher (‹ Plan A ›) so the person can flip
  plans while looking at the calendar.

### 4. One saved chat

- A new table holds the conversation, one row per answered question: the question, what the sheet
  showed (the answer's text lines, note, whether it asked back, and each card's and misfit's label and
  reason, per plan), and when. It is display-only: no event ids or other action targets are stored,
  so a saved answer can never be applied.
- Only answered questions are saved. A failed ask stays visible until the page closes, as in 7c.
- A free-time picker re-ask (7c answers the same entry again when the slot or mood changes) updates
  that entry's saved row instead of adding one, so the chat and the AI's history hold the question
  once. The saved row keeps the latest answer's text; the picker itself is not stored. (My call.)
- The sheet opens with the latest 50 turns; "Show earlier" loads 50 more. A date divider ("Today",
  "Yesterday", "Mon Jan 4") separates days, in the person's zone.
- **When a live answer stops being tappable (my call).** An answer's cards can be applied only while
  all of these hold: it is the newest answer; it arrived in this page; the Ask panel is open or
  collapsed to its bar (closing it clears the ghosts and freezes the answer, as closing cleared the
  thread in 7c); and the calendar hasn't changed since it was checked, other than by this answer's own
  applies and their Undo. Any other change (an edit by hand, a sync, a change from another device once
  the page refreshes) freezes it with "Your calendar changed. Ask again to use this plan." The
  builder decides how the change is detected (for example a fingerprint of the calendar items the
  answer was checked against, compared whenever they update).
- Answers loaded from storage show their cards as plain text with "Ask again to use this plan." Only
  an answer that arrived in this page can be applied, and only the newest one (7c rule).
- **What the AI reads:** the server loads the latest turns itself: at most 20 messages, none older
  than 7 days. Built-in answers still go as the placeholder, never their text. The prompt says earlier
  messages describe an older calendar and the snapshot is what's true now. The client stops sending
  `history`.
- "New conversation" goes away. A "Clear chat" item replaces it, with a confirm ("Delete the whole
  chat? This can't be undone."). It deletes every row. Nothing is deleted automatically.
- Each question is saved by the server action that answered it, after the answer is ready, under the
  signed-in owner. A save failure doesn't fail the answer (logged by code only).
- Account deletion deletes the chat (foreign key to the user, cascade). The account export includes it.

### 5. Things mentioned in passing become task cards

- The prompt tells the AI: when the person mentions something to do that isn't on the calendar or in
  their tasks, propose `add_task` for it. If they gave it a time ("call mom at 5"), propose
  `add_event` at that time instead. Both kinds exist in 7c, so no new proposal kind. It's a card like
  any other, applied only by a tap. (My call.)
- The quality check gets a question that mentions a to-do in passing and expects an add_task card.

## What is stored (new)

Table `ask_turns` (name is the builder's call): `id`, `owner_id` (references `auth.users`, on delete
cascade), `question` (1–500 characters), `answer` (jsonb, the display-only shape above, validated by
Zod on write and read), `created_at`. RLS: owners select, insert, update (only for the picker re-ask), delete, each `TO authenticated`
with the ownership predicate and `WITH CHECK` on insert and update. Index on
`(owner_id, created_at desc)`.

## Left to the builder

- The exact jsonb shape for a saved answer and its Zod schema.
- How the Week view narrows (padding on the layout vs a grid change), as long as all seven days stay
  visible and nothing sits under the panel.
- The overlap layout for ghosts, reusing the existing event layout function.
- The phone bar's exact look, within the prototype's style.
- Tests at every level the earlier stages used: domain (plans checking, history window), component
  (tabs, collapsed bar, frozen saved answers, Clear chat), integration (RLS and cascade on the new
  table), end to end with the fake AI (jump to the changed day, ghosts visible beside the panel on a
  laptop and with the bar on a phone, a reload keeps the chat, plan tabs flip the ghosts).
