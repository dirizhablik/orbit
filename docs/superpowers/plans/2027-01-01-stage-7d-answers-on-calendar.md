# Stage 7d: Answers on the Calendar, Plan Versions and One Saved Chat — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ask Orbit's proposed changes show readably on the calendar the person is looking at (with
up to three plans to flip between), and the conversation is saved to the account until the person
clears it.

**Architecture:** The AI reply gains optional `plans`; the application checks each plan with the
existing `checkProposals` and returns them on `AskAnswer.plans`. A new `ask_turns` table stores a
display-only copy of each answered question; the server reads the AI's history from it and saves
after answering. On the client, the editor's preview state grows from "ghost blocks" to "ghost blocks
plus leaving items", ghosts join `layoutDay`'s overlap layout, and the Ask sheet navigates the
calendar to the first change, narrows the page on a laptop, and collapses to a bar on a phone.

**Tech Stack:** Next.js 16 App Router (server actions), React, Radix Dialog, Tailwind v4, Supabase
(Postgres + RLS), Zod, Vitest (unit, component, integration, quality projects), Playwright.

**Spec:** `docs/superpowers/specs/2026-12-31-stage-7d-answers-on-calendar-design.md` (approved by the
developer 2027-01-01). Read it before your task; where this plan and the spec disagree, the spec wins.

## Global Constraints

- Work on branch `stage-7d/answers-on-calendar`. Commit with plain messages. Never add Claude
  attribution (no `Co-Authored-By: Claude`, no "Generated with Claude Code").
- Never run `pnpm db:reset` (it wiped the developer's real data once). Apply migrations with
  `pnpm exec supabase migration up`, then `pnpm db:types`.
- Architecture (`.claude/rules/architecture.md`): domain is pure (no I/O, no `Date.now()`), ports in
  application, adapters in `src/infrastructure`, components import only application and domain types.
  Server actions in `src/app/(app)/*-action.ts` are the composition root.
- Privacy (`.claude/rules/privacy-security.md`): log ids, counts and error codes only, never a
  question, answer, title or reply. Every new row has `owner_id` with RLS `TO authenticated`, the
  ownership predicate, and `WITH CHECK` on insert and update. Account deletion removes the chat
  (`on delete cascade`); the account export includes it.
- Time (`.claude/rules/time.md`): instants vs local dates; the profile's IANA zone; inject the clock.
- What is sent to the AI changes only in this: history comes from the saved chat — at most 20
  messages, none older than 7 days, built-in answers as the placeholder `(Orbit's built-in answer)`,
  never their text.
- Kept from 7c: 50 AI questions a day (`AI_DAILY_CAP`), the 25 s timeout, `checkProposals` gates
  every proposal, 20 writes per tap (`MAX_TAP_WRITES`) — now per plan.
- Exact copy (verbatim):
  - Frozen live answer: `Your calendar changed. Ask again to use this plan.`
  - Older or loaded answer: `Ask again to use this plan.`
  - Clear chat confirm: `Delete the whole chat? This can't be undone.` with buttons `Delete` and `Cancel`.
  - Header item: `Clear chat` (replaces `New conversation`).
  - Earlier turns: `Show earlier`.
  - Picked plan: `You picked <name>`.
  - Moved ghost: `moved from <time>` (with the weekday first when the old spot is on another day:
    `moved from Fri 3pm`).
  - Date dividers: `Today`, `Yesterday`, else `Mon Jan 4` (with `, 2026` when not the current year).
- Breakpoint: phone is `max-width: 760px`; the Ask panel is 440px wide above it.
- `pnpm check` must pass after every task. The e2e build writes `.next`: stop any server on port 3000
  before `pnpm test:e2e`, and rebuild before starting it again.

## Review Focus

1. **A plan whose first change is on a day the person can't see yet** (asked on Tuesday about next
   Saturday, or asked from Settings): the calendar must land on that day/week with the ghost in view,
   not stay put. Pinned by Task 8's `planHref` tests and Task 10's e2e.
2. **A hand edit between the answer and the tap** (drag an event, then tap Apply all): the answer must
   already be frozen with the "calendar changed" line, and nothing is written. Pinned in Task 6.
3. **Undo after picking a plan** restores the other tabs; applying a card from plan B after Undo works
   with plan B's own indexes, not plan A's. Pinned in Task 7.
4. **A reply with a broken `plans` field** (four plans, a 60-character name, one plan not an object,
   `plans: "x"`): the answer still arrives, tolerant as 7c is. Pinned in Task 2.
5. **A saved row that no longer parses** (older shape, hand-edited jsonb): the chat still opens, the
   row is skipped, the AI history skips it. Pinned in Task 3.

---

### Task 1: Changes carry what a readable preview needs

**Files:**
- Modify: `src/modules/assistant/domain/answer.ts`, `src/modules/assistant/domain/check-proposals.ts`,
  `src/modules/assistant/domain/should-i.ts`
- Test: `tests/unit/domain/assistant-check-proposals.test.ts`, `tests/unit/domain/assistant-decide.test.ts`

**Interfaces:**
- Produces (in `AssistantAction`):
  - `edit_event` gains `title: string`, `lifeAreaId: LifeAreaId | null`, `was: { start: Instant; end: Instant }`.
  - `cancel_event` gains `was: { start: Instant; end: Instant } | null` (null when the item isn't timed).
  - Both are filled from the calendar item in every place that builds them (check-proposals.ts
    `move_event` and `skip_event`, should-i.ts both actions).

- [ ] **Step 1: Write the failing tests.** In the check-proposals test, for a `move_event` of a timed
  event titled "Gym" with area A at 15:00–16:00, expect the action to include
  `{ title: "Gym", lifeAreaId: A, was: { start: <15:00 instant>, end: <16:00 instant> } }`; for a
  `skip_event` of a timed event expect `was` equal to its timing; of an all-day event expect `was: null`.
  In the should-i test, expect "Go from …" to carry `title`, `lifeAreaId`, `was`, and "Skip it" `was`.
- [ ] **Step 2: Run** `pnpm vitest run --project unit tests/unit/domain/assistant-check-proposals.test.ts tests/unit/domain/assistant-decide.test.ts` — expect FAIL (missing fields).
- [ ] **Step 3: Add the fields** to the types and builders. Fix any other test or fixture that builds
  these actions by hand (`grep -rn '"edit_event"\|"cancel_event"' tests src`).
- [ ] **Step 4: Run** `pnpm check` — expect PASS.
- [ ] **Step 5: Commit** `feat(ask): moves and skips carry the event's title, area and old time`.

---

### Task 2: Plans in the AI reply, checked one by one

**Files:**
- Modify: `src/modules/assistant/domain/ai-reply.ts`, `src/modules/assistant/domain/answer.ts`,
  `src/modules/assistant/application/ask.ts`, `src/app/(app)/ask-action.ts` (log `plans`), `src/infrastructure/ai/openai-compatible.ts` (prompt)
- Test: `tests/unit/domain/assistant-ai-reply.test.ts` (new), `tests/unit/application/ask.test.ts`, `tests/unit/infrastructure/openai-compatible.test.ts`

**Interfaces:**
- Produces:
  - `AiReplySchema` gains `plans: z.array(z.unknown()).optional().catch(undefined)`.
  - `plansOf(reply: AiReply): { name: string | null; proposals: unknown[] }[]` in ai-reply.ts: each
    plan parsed alone with `{ name: string, trimmed, 1+ chars, cut to 40; proposals: array, default [] }`;
    invalid plans dropped; the first 3 kept. Two or more valid → those plans. Exactly one valid →
    `[{ name: null, proposals: thatPlan.proposals }]`. None (or no `plans`) →
    `[{ name: null, proposals: reply.proposals }]`.
  - `export type AnswerPlan = { name: string; actions: AssistantAction[]; misfits: { title: string; why: string }[] }`
    in domain answer.ts, and `AskAnswer` (ask.ts) gains `plans: AnswerPlan[]`: empty for rules answers and single-plan AI
    answers (whose changes stay in `actions`/`misfits` as in 7c); two or three entries for versions,
    with top-level `actions` and `misfits` empty.
  - `planAt(answer: Pick<AssistantAnswer, "actions" | "misfits"> & { plans: readonly AnswerPlan[] }, n: number): { name: string | null; actions: AssistantAction[]; misfits: { title: string; why: string }[] }`
    in domain answer.ts (client components import it, so it can't live in the application layer,
    which pulls in server code): `plans[n]` when there are plans, else the top level with
    `name: null`. Every reader goes through it.
  - `asks` is true only when no plan has an action.
  - `AskLog` gains `plans: number` (1 without versions); `proposals.sent/valid/dropped` sum over plans.
    `askAction` logs `plans`.

- [ ] **Step 1: Write failing `plansOf` tests:** no `plans` → top-level proposals; two valid plans →
  both, names kept; one valid plan → its proposals with `name: null`; four plans → first three;
  a 60-character name → first 40 characters; `plans: "x"` → reply still parses and falls back to
  top-level proposals; `plans: [{ name: "A", proposals: [] }, 7, { name: "", proposals: [] }]` → one
  valid plan → `name: null`. (Review Focus 4.)
- [ ] **Step 2: Write failing `ask` tests** (fake model): a reply with two plans "Go to the party" /
  "Stay in and rehearse", each with one valid and one invalid proposal → `answer.plans` has two
  entries with one action and one misfit each, `answer.actions` is `[]`, `log.plans === 2`,
  `log.proposals.sent === 4`. A plan's 21 writes are capped as in 7c, per plan (one plan over, the
  other unaffected). A reply with `asks: true` and one plan with an action → `asks: false`.
- [ ] **Step 3: Run** `pnpm vitest run --project unit tests/unit/domain/assistant-ai-reply.test.ts tests/unit/application/ask.test.ts` — expect FAIL.
- [ ] **Step 4: Implement** `plansOf`, `AnswerPlan`, `planAt`, the per-plan `checkProposals` loop and the
  log counts.
- [ ] **Step 5: Extend `SYSTEM_PROMPT`.** Keep every 7c line. Add to Rules:
  - `- Earlier messages describe the calendar as it was then; the snapshot is what's true now.`
  - `- When the question is a real choice between different days (go or don't go; this or that), offer 2 or 3 plans instead of "proposals", each named by what it chooses ("Go to the party", "Stay in and rehearse"). A plain request ("plan my week") gets one list of proposals.`
  - `- When they mention something to do that isn't on the calendar or in their tasks, propose add_task for it; if they gave it a time ("call mom at 5"), propose add_event at that time instead.`
  And to the reply keys: `- "plans" (optional): a list of 2 or 3 {"name": 1-40 characters, "proposals": [...]} when offering versions; then "proposals" is ignored.`
  Add a unit assertion in the openai-compatible test that the prompt contains `"plans"` and `add_task`.
- [ ] **Step 6: Run** `pnpm check` — PASS.
- [ ] **Step 7: Commit** `feat(ask): the AI can offer up to three plans, each checked on its own`.

---

### Task 3: The saved chat table and its repository

**Files:**
- Create: `supabase/migrations/20270101000000_ask_turns.sql`, `src/modules/assistant/domain/chat.ts`,
  `src/infrastructure/db/ask-chat-repository.ts`, `tests/integration/ask-chat.test.ts`,
  `tests/unit/domain/assistant-chat.test.ts`
- Modify: `src/modules/assistant/domain/index.ts`, `src/modules/assistant/application/ports.ts`,
  `src/infrastructure/db/database.types.ts` (generated), `src/app/(app)/data.ts` (`chat` in `deps()`),
  `src/modules/profile/application/account-use-cases.ts` (export), `tests/unit/application/account.test.ts`,
  `tests/integration/account.test.ts`

**Interfaces:**
- Produces (domain `chat.ts`):
  - `SavedAnswerSchema` (Zod) and `type SavedAnswer = { ai: boolean; lines: string[]; note: string | null; asks: boolean; plans: { name: string | null; cards: { label: string; detail: string | null }[]; misfits: { title: string; why: string }[] }[] }`.
    Limits: `lines` ≤ 200 of ≤ 2000 chars; `note` ≤ 300; 1–3 plans; `name` ≤ 40; `cards` and
    `misfits` ≤ 100 each; `label`, `title` ≤ 300; `detail`, `why` ≤ 500. A rules answer or a
    single-plan AI answer is one plan with `name: null`.
  - `type ChatTurn = { id: string; question: string; answer: SavedAnswer; createdAt: Instant }`.
- Produces (application `ports.ts`):
  ```ts
  export interface AskChatRepository {
    /** Saves one answered question; returns its id. */
    add(userId: UserId, turn: { question: string; answer: SavedAnswer; createdAt: Instant }): Promise<string>;
    /** Replaces a turn's answer (the picker asked again); false when the user has no such turn. */
    update(userId: UserId, id: string, answer: SavedAnswer): Promise<boolean>;
    /** Newest first: at most `limit`, created before `before` and at or after `since` when given. */
    list(userId: UserId, opts: { limit: number; before?: Instant; since?: Instant }): Promise<ChatTurn[]>;
    clear(userId: UserId): Promise<void>;
    /** Oldest first, for the account export. */
    listAll(userId: UserId): Promise<ChatTurn[]>;
  }
  ```
- `AccountExport` gains `askChat: { question: string; answer: SavedAnswer; createdAt: Instant }[]`;
  `exportAccountData`'s deps gain `chat: Pick<AskChatRepository, "listAll">`; `deps()` gains
  `chat: new SupabaseAskChatRepository(db)`.

- [ ] **Step 1: Write the migration** in the style of `20261218000001_sleep_overrides.sql` (header
  comment with the rollback line): `public.ask_turns (id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade, question text not null check
  (char_length(question) between 1 and 500), answer jsonb not null, created_at timestamptz not null
  default now())`, index `ask_turns_owner_created on (owner_id, created_at desc)`, RLS on, four
  policies (select, insert with check, update using + with check, delete) `to authenticated` with
  `(select auth.uid()) = owner_id`, and the same revokes as sleep_overrides.
- [ ] **Step 2: Apply and generate types:** `pnpm exec supabase migration up && pnpm db:types`.
- [ ] **Step 3: Write failing integration tests** (`tests/integration/ask-chat.test.ts`, helpers as in
  `ask-orbit-rls.test.ts`): another user selects, updates and deletes nothing of A's and can't insert
  with A's `owner_id`; a 501-character question is refused by the database; deleting A removes A's
  rows; the repository's `list` returns newest first, honours `limit`, `before` and `since`; `update`
  of B's id by A returns false and changes nothing; `clear` removes only A's rows; a row whose
  `answer` jsonb is `{"old": true}` (inserted with the admin client) is skipped by `list` and
  `listAll` (Review Focus 5). In `tests/integration/account.test.ts`, the export holds `askChat`
  for the user only.
- [ ] **Step 4: Write failing domain tests** for `SavedAnswerSchema`: accepts a one-plan and a
  three-plan answer; refuses four plans and a 41-character name.
- [ ] **Step 5: Run** `pnpm vitest run --project unit tests/unit/domain/assistant-chat.test.ts` and
  `pnpm test:integration -- ask-chat account` — expect FAIL.
- [ ] **Step 6: Implement** `chat.ts`, the port, `SupabaseAskChatRepository` (validate with
  `SavedAnswerSchema` on write and read; drop rows that don't parse; errors as `storage_failed` with
  the code only, as `hidden-suggestion-repository.ts` does), the `deps()` wiring and the export.
- [ ] **Step 7: Run** `pnpm check && pnpm test:integration` — PASS.
- [ ] **Step 8: Commit** `feat(ask): a saved chat table, owner-only, deleted with the account, in the export`.

---

### Task 4: The server reads the AI's history from the chat and saves each answer

**Files:**
- Modify: `src/modules/assistant/domain/chat.ts`, `src/modules/assistant/application/ask.ts`,
  `src/modules/assistant/application/index.ts`, `src/app/(app)/ask-action.ts`,
  `src/components/settings/privacy-panel.tsx`
- Create: `src/modules/assistant/application/chat.ts`
- Test: `tests/unit/domain/assistant-chat.test.ts`, `tests/unit/application/ask.test.ts`,
  `tests/unit/application/ask-chat.test.ts`, `tests/component/privacy-panel.test.tsx`

**Interfaces:**
- Consumes: `AskChatRepository`, `SavedAnswer`, `ChatTurn` (Task 3); `AskAnswer.plans`, `planAt` (Task 2).
- Produces:
  - Domain `aiHistory(turns: readonly ChatTurn[], now: Instant): { who: "you" | "orbit"; text: string }[]`:
    turns created within the 7 days before `now` (`createdAt > now − 7 days`), oldest first, each as
    the question then Orbit's text (`answer.lines.join("\n")` cut to 2000 characters when
    `answer.ai`, else `(Orbit's built-in answer)`), skipping empty texts, newest 20 messages kept.
  - Application `savedOf(answer: AskAnswer): SavedAnswer` (in ask.ts): `ai: intent === "ai"`, one
    plan per `planAt` plan; a card per action (`label`, `detail ?? null`); the picker is not stored.
  - `AskInputSchema` loses `history`; gains `turnId: z.string().uuid().optional()`, accepted only with
    `picker` (refuse `turnId` without `picker` as `validation_failed`).
  - `AskDeps` gains `chat: AskChatRepository`. `ask()` returns `{ answer, log, turnId: string | null }`:
    it reads `chat.list(userId, { limit: 10, since: now − 7 days })` only when it will call the AI,
    passes `aiHistory(…)` to `converse`, and after the answer is ready saves it — `chat.update` when
    `turnId` is given (result `turnId` if updated, else `null`), otherwise `chat.add` with
    `createdAt: now`. A read or save failure never fails the answer: it warns
    `assistant.chat_read_failed` / `assistant.chat_save_failed` with `{ code }` only and carries on
    (no history / `turnId: null`).
  - `askAction` returns `{ ok: true; answer: AskAnswer; turnId: string | null } | { ok: false }`.
  - `loadChat(actor, input: { before?: Instant }, deps: { chat }): Promise<{ turns: ChatTurn[]; more: boolean }>`
    in application chat.ts: 50 per page (`CHAT_PAGE = 50`), returned oldest first, `more` when a 51st
    exists. `clearChat(actor, deps): Promise<void>`.
  - Server actions in ask-action.ts: `askChatAction(input: unknown)` (Zod `{ before?: InstantSchema }`
    strict) → `{ ok: true; turns: ChatTurn[]; more: boolean } | { ok: false }`, and
    `clearAskChatAction()` → `{ ok: boolean }`. Both log codes only on failure.

- [ ] **Step 1: Write failing `aiHistory` tests:** a turn 7 days and 1 minute old is left out, one
  6 days old is in; a built-in answer goes as `(Orbit's built-in answer)`; 12 turns give the newest
  20 messages; an AI answer longer than 2000 characters is cut; order is oldest first. Use a fixed
  `now`, in a zone where the 7-day edge crosses the 2027-03-14 US DST change.
- [ ] **Step 2: Rewrite the 7c history tests in ask.test.ts** (they sent `history`): the model gets
  `aiHistory` of the fake repository's turns; `history` in the input is now refused; a `chat.list`
  that throws still answers, with history `[]`, and warns `assistant.chat_read_failed`; the answer is
  saved with `createdAt === NOW` and `turnId` returned; a failing `chat.add` returns `turnId: null`
  and warns `assistant.chat_save_failed`; a picker input with `turnId` calls `update` and never `add`;
  `turnId` without `picker` is refused; with the AI off no `list` call is made; warn payloads hold
  only `code`.
- [ ] **Step 3: Write failing `loadChat`/`clearChat` tests** with a fake repository: 51 rows → 50
  turns oldest first and `more: true`; `before` passed through.
- [ ] **Step 4: Run** the three unit files — expect FAIL.
- [ ] **Step 5: Implement.** Wire `chat` into `askAction`'s deps (it's already in `deps()` from Task 3).
- [ ] **Step 6: Settings copy.** In privacy-panel.tsx change `your conversation so far` to
  `the last week of your chat with Orbit`, and append the sentence
  ` Your chat with Orbit is saved to your account until you clear it.` after the "never sent"
  sentence. Update its component test.
- [ ] **Step 7: Run** `pnpm check` — PASS.
- [ ] **Step 8: Commit** `feat(ask): the server keeps the chat and reads the AI's history from it`.

---

### Task 5: Readable previews on the calendar

**Files:**
- Modify: `src/modules/events/domain/layout.ts`, `src/components/editor/editor-provider.tsx`,
  `src/components/calendar/drag-ghost.tsx` (`AddGhost`), `src/components/calendar/day-timeline.tsx`,
  `src/components/calendar/week-grid.tsx`, `src/components/calendar/event-block.tsx`,
  `src/components/calendar/month-grid.tsx`, `src/components/ask/answer-view.tsx` (preview building only)
- Test: `tests/unit/domain/layout.test.ts`, `tests/component/add-ghost.test.tsx`,
  `tests/component/calendar-blocks.test.tsx`, `tests/component/ask-sheet.test.tsx`

**Interfaces:**
- Consumes: Task 1's `title`, `lifeAreaId`, `was` on `edit_event` / `cancel_event`.
- Produces:
  - Domain: `type GhostSlot = { key: string; startMinute: number; endMinute: number }`,
    `type PlacedGhost = GhostSlot & { left: number; width: number }`, and
    `layoutDayWithGhosts(day: CalendarDay, zone: TimeZoneId, ghosts: readonly GhostSlot[]): { blocks: PlacedBlock[]; ghosts: PlacedGhost[] }`
    running the existing lane algorithm over items and ghosts together; `layoutDay(day, zone)` becomes
    `layoutDayWithGhosts(day, zone, []).blocks` with unchanged results.
  - Editor: `AddProposal` gains `movedFrom: string | null` (the ghost's "moved from …" text). The
    preview state becomes `type Previews = { adds: readonly AddProposal[]; leaving: readonly { key: string; date: LocalDate }[] }`;
    `Editor.previews: Previews` and `showPreviews(previews: Previews)`; empty is
    `{ adds: [], leaving: [] }`. `leaving` holds item keys (the action's `itemKey`) of events a plan
    moves or skips.
  - Ghosts and leaving blocks carry the attribute `data-preview` (Task 8 scrolls to them).

- [ ] **Step 1: Failing layout tests:** `layoutDay` results are unchanged for an existing fixture
  (deep-equal to before); a ghost 15:00–16:00 over an event 15:00–16:00 gets `width` 0.5 and the event
  `width` 0.5, side by side (different `left`); a ghost with no overlap gets `left: 0, width: 1`.
- [ ] **Step 2: Failing component tests:**
  - AddGhost with an area previews in the area's colour (7c's edit_event ghost had none: now it
    takes `lifeAreaId`).
  - A ghost with `movedFrom: "3pm"` shows `moved from 3pm`.
  - An `EventBlock` whose item key is in `leaving` has its title struck through (`line-through`) and
    is faded; others are not.
  - In the Ask sheet test, an AI answer with a move of "Gym" from Fri 15:00 to Sat 09:00 shows
    `{ adds: [{ title: "Gym", date: Sat, movedFrom: "Fri 3pm", … }], leaving: [{ key: gymKey, date: Fri }] }`;
    a same-day move gives `movedFrom: "3pm"`; a skip adds only `leaving`; an applied card's entries leave.
  - The month grid marks a day that has a preview (`data-plan-day` on its cell).
- [ ] **Step 3: Run** the listed files — expect FAIL.
- [ ] **Step 4: Implement.** Day timeline and week grid read `proposal` and `previews` from the editor,
  build `GhostSlot`s for the day (key = index), lay them out with `layoutDayWithGhosts`, and pass the
  placed ghosts to a presentational `AddGhost`. The old spot's time for `movedFrom` uses
  `formatClock` (and the short weekday when the day differs). Free-time answers still show no ghosts.
- [ ] **Step 5: Run** `pnpm check` — PASS.
- [ ] **Step 6: Commit** `feat(calendar): previews show title, area and "moved from", strike what leaves, and sit beside what they overlap`.

---

### Task 6: The sheet shows the saved chat; a live answer freezes when the calendar changes

**Files:**
- Modify: `src/components/ask/ask-sheet.tsx`, `src/components/ask/answer-view.tsx`,
  `src/components/editor/editor-provider.tsx`, `src/components/layout/sync-on-open.tsx`
- Create: `src/components/ask/saved-answer.tsx`, `src/components/ask/day-divider.ts`
- Test: `tests/component/ask-sheet.test.tsx`, `tests/component/editor-provider.test.tsx`,
  `tests/component/sync-on-open.test.tsx`, `tests/unit/ask-day-divider.test.ts`

**Interfaces:**
- Consumes: `askChatAction`, `clearAskChatAction`, `askAction`'s `turnId` (Task 4); `ChatTurn`, `SavedAnswer` (Task 3).
- Produces:
  - Editor: `revision: number`, bumped after every successful save or Undo except an Ask batch
    (`op: "batch"`) and the Undo of one (undo input `kind: "batch"`); `calendarChanged(): void` bumps
    it too. `useCalendarChanged(): () => void` returns the editor's `calendarChanged`, or a no-op
    outside an `EditorProvider`. `SyncOnOpen` calls it when the sync reports `changed`.
  - `dayDivider(at: Instant, now: Instant, zone: TimeZoneId): string` → `Today` / `Yesterday` /
    `Mon Jan 4` / `Thu Dec 31, 2026` (year when not `now`'s year in `zone`).
  - Ask sheet entry state adds `{ kind: "saved"; turn: ChatTurn }` for loaded turns, and the answered
    state adds `turnId: string | null`, `frozen: null | "changed" | "closed"`, `revision: number`
    (the editor's revision when it arrived).
  - `AnswerView` prop `frozen: null | "changed" | "closed"`; `live = newest && frozen === null` for AI
    answers. When not live and cards are left it shows `Your calendar changed. Ask again to use this plan.`
    for `"changed"`, else `Ask again to use this plan.`
  - `SavedAnswerView({ answer: SavedAnswer })`: lines, note, each plan (name as a small heading when
    not null) with its cards as plain text (label, detail) and misfits; `Ask again to use this plan.`
    when any card exists. No buttons.

- [ ] **Step 1: Failing tests (ask-sheet):**
  - Opening loads the chat once (`askChatAction` called with `{}`): saved turns render as
    `SavedAnswerView`, oldest first, with date dividers; no `Apply` buttons on them.
  - `more: true` shows `Show earlier`; clicking it calls `askChatAction({ before: <oldest createdAt> })`
    and prepends the turns.
  - A new question calls `askAction({ question })` — no `history` key.
  - A picker re-ask sends `{ question, picker, turnId }` with the entry's `turnId`.
  - Closing and reopening the sheet keeps the thread; the answer that was live shows
    `Ask again to use this plan.` and no `Apply`; ghosts are cleared on close (`previews.adds` empty).
  - After an AI answer with cards, a hand save through the editor (bump `revision`) freezes it:
    `Your calendar changed. Ask again to use this plan.` and no `Apply` (Review Focus 2). Applying one
    of its own cards, and that card's Undo, do not freeze it.
  - `Clear chat` (shown when the thread isn't empty) opens the confirm; `Cancel` keeps everything;
    `Delete` calls `clearAskChatAction` and empties the thread, and on `{ ok: false }` keeps the
    thread. `New conversation` no longer exists.
  - A failed ask shows `Couldn't answer. Try again.` and isn't loaded back by the next open.
- [ ] **Step 2: Failing tests (editor, sync-on-open, divider):** `revision` increments on an event
  save and its Undo, not on `batch` nor its Undo; `useCalendarChanged` outside a provider is a no-op;
  SyncOnOpen with `changed: true` bumps the revision. `dayDivider` across 2026-12-31 → 2027-01-01 in
  `America/Los_Angeles` with the server in UTC: an instant at 2027-01-01T06:00Z (Dec 31 local) with
  `now` 2027-01-01T20:00Z gives `Yesterday`; a date three days back gives its weekday form; last
  year's gives the `, 2026` form.
- [ ] **Step 3: Run** the files — expect FAIL.
- [ ] **Step 4: Implement.** Load the chat on the first open of the page (retry on the next open if it
  failed). Freezing on close applies to every answered entry. The `revision` check is an effect
  comparing the newest answered entry's `revision` with the editor's. Keep 7c's one-ask-at-a-time and
  version rules. Clear-chat confirm uses the project's `Dialog` from `src/components/ui`.
- [ ] **Step 5: Run** `pnpm check` — PASS.
- [ ] **Step 6: Commit** `feat(ask): the sheet opens the saved chat, and a live plan freezes when the calendar changes`.

---

### Task 7: Plan tabs

**Files:**
- Modify: `src/components/ask/answer-view.tsx`, `src/components/ask/ask-sheet.tsx`
- Test: `tests/component/ask-sheet.test.tsx`

**Interfaces:**
- Consumes: `AskAnswer.plans`, `planAt` (Task 2); previews (Task 5).
- Produces:
  - The answered entry state gains `plan: number` (0 on arrival). `applied` holds indexes into
    `planAt(answer, plan).actions`.
  - `AnswerView` props `plan: number` and `onPlan(n: number): void`. With `answer.plans.length >= 2`
    it shows one toggle button per plan (`aria-pressed` on the selected) above the cards; cards,
    misfits, `Apply all` and the previews come from `planAt(answer, plan)`.
  - Once anything of the selected plan is applied, the other plans' buttons are `disabled` and a line
    `You picked <name>` shows; when `applied` is empty again (Undo) they are enabled.
  - `changesLeft(answer: AskAnswer, plan: number, applied: Record<number, string>): number` exported
    from answer-view.tsx: cards of that plan not yet applied (Task 9's bar uses it).

- [ ] **Step 1: Failing tests:** two plans render two buttons, the first pressed, its cards shown and
  its ghosts previewed; pressing the second swaps the cards and the previews; applying a card of
  plan 2 disables plan 1's button and shows `You picked Stay in and rehearse`; the toast's Undo
  re-enables it; then switching to plan 1 and applying its card writes plan 1's steps (Review
  Focus 3); an answer without plans shows no plan buttons; a not-live answer's plan buttons still
  switch the text but show no `Apply`.
- [ ] **Step 2: Run** `pnpm vitest run --project component tests/component/ask-sheet.test.tsx` — FAIL.
- [ ] **Step 3: Implement.** Switching plan resets nothing else; it is refused while any card is applied.
- [ ] **Step 4: Run** `pnpm check` — PASS.
- [ ] **Step 5: Commit** `feat(ask): versions show as plan tabs; picking one sets the others aside until Undo`.

---

### Task 8: The calendar goes to the plan; the panel no longer covers it

**Files:**
- Create: `src/components/ask/plan-nav.ts`
- Modify: `src/components/ask/ask-sheet.tsx`, `src/app/(app)/layout.tsx`
- Test: `tests/unit/plan-nav.test.ts`,
  `tests/component/ask-sheet.test.tsx`, `tests/component/app-layout.test.tsx`

**Interfaces:**
- Consumes: `planAt` (Task 2), Task 1's `was`, the `plan` state (Task 7), `data-preview` (Task 5).
- Produces:
  - `firstChangeDate(actions: readonly AssistantAction[], applied: Record<number, string>, zone: TimeZoneId): LocalDate | null`:
    the earliest local date among unapplied timed changes — `add_event(s)` starts, `edit_event`
    `start` and `was.start`, `cancel_event` `was.start`, `schedule_task(s)` starts; null when none.
  - `planHref(at: { pathname: string; search: URLSearchParams }, date: LocalDate, today: LocalDate, weekStartsOn: "monday" | "sunday", phone: boolean): string | null`
    — null means "already on screen":
    - `/` shows `search.get("date") ?? today`: null when equal, else `/` for today or `/?date=<date>`.
    - `/week` with `view=month`: null (the month stays; Task 5 marks the days).
    - `/week` shows the week `parseWeekParam(search.get("start"), today, weekStartsOn)`: null when
      `weekStartOf(date, weekStartsOn)` is that week, else `/week?start=<weekStartOf(date)>`.
    - Any other path: `/?date=<date>` (or `/` for today) on a phone, `/week?start=<weekStartOf(date)>` on a laptop.
  - The Ask sheet, when an AI answer arrives and when the plan changes: computes `firstChangeDate`;
    if not null, `router.push(href)` when `planHref` gives one; then, after the previews render,
    scrolls the topmost `[data-preview]` element into view (`block: "center"`). `phone` is
    `matchMedia("(max-width: 760px)").matches`; `today` is the date of the answer's `now` in `zone`;
    `weekStartsOn` from the editor.
  - Laptop narrowing: the Ask provider marks its subtree while open (e.g. a `contents` wrapper with
    `data-ask="open"` and a group name); `<main>` gets 440px right padding in that state above 760px.
    All seven week columns stay visible beside the panel.

- [ ] **Step 1: Failing unit tests for `plan-nav`:** each `planHref` branch above, including: on
  `/week?start=2027-01-04` (Monday weeks) with the change on 2027-01-09 → null; with 2027-01-12 →
  `/week?start=2027-01-11`; on `/` (today 2027-01-05) with the change today → null; from `/settings`
  on a phone → `/?date=2027-01-09`, on a laptop → `/week?start=2027-01-04`; Sunday-start weeks give
  `/week?start=2027-01-03`. `firstChangeDate`: a move from Fri to Sat gives Fri; applied actions are
  ignored; a skip with `was: null` and an add_task give null; a change at 23:30 local in
  `Asia/Tokyo` counts on its local date, not the UTC one.
- [ ] **Step 2: Failing component tests:** an AI answer changing a day not on screen pushes the
  expected href (mocked router); an answer already on screen pushes nothing; a rules answer pushes
  nothing; the layout test finds the padding class on `<main>` while the sheet is open.
- [ ] **Step 3: Run** the files — FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run** `pnpm check` — PASS.
- [ ] **Step 6: Commit** `feat(ask): the calendar goes to the plan's first change and makes room for the panel`.

---

### Task 9: On a phone, the sheet collapses to a bar

**Files:**
- Modify: `src/components/ask/ask-sheet.tsx`, `src/components/ask/answer-view.tsx`
- Test: `tests/component/ask-sheet.test.tsx`

**Interfaces:**
- Consumes: `changesLeft` (Task 7), `planAt` (Task 2), the phone check (Task 8).
- Produces:
  - AskProvider state `collapsed: boolean`. It becomes true when, on a phone, a live AI answer
    arrives whose plan has at least one card; false when the person taps the bar outside its buttons,
    asks again (the add bar too), the answer freezes, or the sheet closes. An answer without cards
    keeps the sheet open.
  - While collapsed the thread and input stay mounted but hidden (so the live answer's previews
    stay), and a bar shows: with plans, a switcher `‹ <plan name> ›` (buttons
    `aria-label="Previous plan"` / `"Next plan"`, disabled when the other plans are set aside, as in
    Task 7); `<N> changes` (`1 change` for one) from `changesLeft`; and `Apply all` when N ≥ 1. With
    N = 0 it shows `All applied`.
  - `AnswerView` prop `controls?: { current: { applyAll(): void } | null }`, which the live answer fills,
    so the bar's `Apply all` runs the same batch (one Undo) as the answer's own button.

- [ ] **Step 1: Failing tests** (mock `matchMedia` to match `(max-width: 760px)`): an AI answer with two
  cards collapses the sheet to a bar reading `2 changes` with `Apply all`; tapping `Apply all` applies
  both in one batch and the bar reads `All applied`; tapping the bar's text expands the sheet; with
  two plans, `Next plan` switches the plan (the previews change) and reads the second name; an answer
  with no cards doesn't collapse; on a laptop (`matches: false`) nothing collapses.
- [ ] **Step 2: Run** `pnpm vitest run --project component tests/component/ask-sheet.test.tsx` — FAIL.
- [ ] **Step 3: Implement** the bar within the prototype's style (quiet card, border-top, 56px tall,
  the primary button on the right).
- [ ] **Step 4: Run** `pnpm check` — PASS.
- [ ] **Step 5: Commit** `feat(ask): on a phone the answer folds into a bar so the day shows`.

---

### Task 10: End to end with the fake AI, and the quality question

**Files:**
- Modify: `tests/e2e/fixtures/fake-ai-server.mjs`, `tests/e2e/ask-ai.spec.ts` (only where 7c's
  "New conversation" or closing behaviour changed), `tests/quality/ask-quality.test.ts`
- Create: `tests/e2e/ask-calendar.spec.ts`

**Interfaces:**
- Consumes: everything above.
- Produces: fake AI reply for a question containing `party or rehearse`: two plans,
  `"Go to the party"` (add_event `Party` Saturday 20:00–23:00) and `"Stay in and rehearse"`
  (add_event `Rehearse` Saturday 19:00–21:00), built from the snapshot's free stretches like the
  existing `plan my saturday` reply.

- [ ] **Step 1: Write the e2e tests** (both projects unless noted):
  - `plan my saturday` asked from `/settings`: the page lands on the calendar (laptop: the week
    holding Saturday; phone: `/?date=<Saturday>`), and a ghost is inside the viewport; on the laptop
    its box ends left of the panel's left edge; on the phone the sheet shows the bar and the ghost is
    above the bar.
  - Reload keeps the chat: ask, reload, open Ask Orbit: the question and answer text are there, with
    `Ask again to use this plan.` and no `Apply`.
  - `party or rehearse`: two plan buttons; the calendar shows the `Party` ghost; choosing the second
    shows `Rehearse` and not `Party`.
  - Clear chat: confirm with `Delete`, reload, open: the thread is empty and the chips show.
  - A hand edit freezes the plan (desktop only): ask `plan my saturday`, drag or edit an event through
    the calendar, see `Your calendar changed. Ask again to use this plan.`
- [ ] **Step 2: Quality question.** Add to the quality set: `Plan my afternoon. Also I need to call mom.`
  expecting at least one valid `add_task` or `add_event` proposal whose title matches `/mom/i`, and
  no ids in the message (the 7c assertion).
- [ ] **Step 3: Run e2e:** stop any server on port 3000, then `pnpm test:e2e` — all pass (7c's
  skips unchanged). Rebuild (`pnpm build`) before restarting the app on port 3000.
- [ ] **Step 4: Run the quality set** with the real model: `pnpm test:quality` — all pass. (It reads
  `.env.local` itself; never print the key.)
- [ ] **Step 5: Run** `pnpm check && pnpm test:integration && pnpm build` — PASS.
- [ ] **Step 6: Commit** `test(ask): answers on the calendar, plans, the saved chat, end to end`.
