# Testing Strategy

Tests guard behavior and the security invariants. Cover the riskiest logic (time, authorization,
planning) most heavily. No test may require production credentials or network access to Supabase
or Google.

## Layout

| Suite       | Location             | Runner                         | Environment                | Scope                                                                                                                                                                                  |
| ----------- | -------------------- | ------------------------------ | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit        | `tests/unit/**`      | Vitest                         | `node`                     | Domain logic, use cases with fakes, infrastructure helpers, route handlers and server actions                                                                                          |
| Component   | `tests/component/**` | Vitest + React Testing Library | `jsdom`                    | Client components: tab navigation, account menu, empty state, task lists; accessibility and interactions                                                                               |
| Integration | `tests/integration/` | Vitest                         | Local Supabase (Docker)    | Repositories, RLS policies, account export and deletion against a real database                                                                                                        |
| End-to-end  | `tests/e2e/**`       | Playwright                     | `next build && next start` | Sign-in via Mailpit, auth flows, routing, accessibility, security headers, export auth, health check, repeating events, the repeat editor, tasks and the Inbox, Areas, Slipping and Me |

Playwright runs two projects: **Desktop Chrome** and **Pixel 7** (mobile Chromium, with touch). Only
Chromium is installed in CI, to keep it fast. Calendar drags (`drag.spec.ts`) use the mouse on
desktop and CDP touch events (`Input.dispatchTouchEvent`) on Pixel 7 for the hold and the swipe;
the emulator isn't a phone, so a stage that changes touch gestures is also checked on a real iPhone.
Repeating events (`repeats.spec.ts`) drag and delete with each scope in the "This event / This and
following events / All events" dialog; Cancel must slide the block back and send nothing. The repeat
editor (`repeat-editor.spec.ts`) makes a one-off weekly from the card, sets a Custom… rule (every 2
weeks on Monday and Wednesday), stops a series with "Does not repeat" and changes a series to daily
with All events, then reloads the weeks that should and shouldn't have it. Custom… must open on Enter,
not when the arrow keys step onto it (desktop only; macOS's closed select ignores arrows, so there the
test types a letter instead). Shared helpers (sign-in in New York, seeding with the service role,
drags) live in `tests/e2e/helpers/calendar.ts`.

Stage 4a (tasks and the Inbox) adds suites at every level. Unit: the free-slot search
(`free-slot.test.ts`: window edges, the half-hour round-up, 14 days, both DST days, a profile zone
different from the server's), the task domain (`task.test.ts`: list order, missed blocks, the add
bar's default length), the use cases with fakes (`tasks.test.ts`, `schedule-task.test.ts`: add,
edit, done, delete and schedule (moving a missed block too), each with its Undo; another user's task
and deleting a Canvas task are refused) and slot text (`task-format.test.ts`). Component: the Inbox
(`inbox.test.tsx`), the task card (`task-card.test.tsx`), list drags onto the timeline
(`list-drag.test.tsx`), a task block's Done and Unschedule (`event-card.test.tsx`), the add bar, and
Today's and Week's lists. Integration (`tasks-inbox.test.ts`): RLS on tasks and on linking an event
to another owner's task, the column grants, the `estimate_minutes` check, one block per task,
`restore_event` keeping `task_id`, a deleted task nulling its block's link, and a Canvas re-sync
through `upsert_synced_tasks` keeping the user's estimate, status and area. End-to-end
(`tasks.spec.ts`): add "Buy groceries" from the add bar, Schedule then from the Inbox and find the
block on Week after reload; drag a "Not scheduled yet" row to 2pm on Today (desktop only); and
schedule a Canvas assignment from "Due from Canvas", check it off, and Undo. Slot times depend on
the clock, so the E2E matches toasts by prefix ("Scheduled: Buy groceries, ") and opens the week of
the block it reads back with the service role.

Stage 4b (the add bar that understands you) adds suites at every level. Unit: the word reader's
table (`tests/unit/domain/add-text.test.ts`: days, times, lengths, due, areas, questions and
half-typed input), the free-slot search's day window and "tonight" start (`free-slot.test.ts`) and
the add-from-bar use case with fakes (`add-from-bar.test.ts`: placement, Inbox fallbacks, one Undo).
Component: the add bar's preview strip and Enter (`add-bar.test.tsx`) and the dashed ghost block
(`add-ghost.test.tsx`). Integration (`add-from-bar.test.ts`): a scheduled add makes a task plus its
linked event, and an Inbox add only a task. End-to-end (`add-bar.spec.ts`, browser in Tokyo and
profile in New York): "gym sunday 10am 1h" shows its strip and ghost, Enter schedules it and Undo
removes it; Escape, navigating Today and Week, and Enter leave no ghost; "essay due friday" lands in
the Inbox with its due day; a question gets "Ask Orbit arrives in a later stage." and keeps its text;
an overlap warns and is scheduled anyway. Day labels are computed in New York, so the run day
doesn't matter. Week-grid checks are desktop-only.

Stage 5 (autopilot and notices) adds suites at every level. Unit: the meal planner and its windows
(`plan-basics.test.ts`: the grid, moved, late dinner, pinned meals, midnight-crossing events, both DST
days with a profile zone different from the browser's), the routine's bed, heavy-work and slot-end
minutes (`routine.test.ts`), the day's busy time for scheduling (`basics-day.test.ts`), meal
overrides (`override.test.ts`), place keys and junk locations (`place.test.ts`),
walks and leave times (`walk.test.ts`), the notice rules (`notices.test.ts`), the use cases with
fakes (`basics.test.ts`), the map lookups (`lookups.test.ts`) and pending meal saves and their
Retry (`editor-pending.test.ts`). Component: meals, leave notes
and the meal card on Today (`basics-today.test.tsx`, including Review Focus 1 on 2026-03-08), meals on
Week (`basics-week.test.tsx`), From Orbit (`from-orbit.test.tsx`), the Routine panel
(`routine-form.test.tsx`) and the Places panel (`places-panel.test.tsx`). Integration: the six new
tables' RLS and grants (`autopilot-rls.test.ts`), their repositories (`basics-repositories.test.ts`, `places.test.ts`), the OpenRouteService client
(`openrouteservice-client.test.ts`, against a local stub server) and
the account export holding all six, for the user only (`account.test.ts`). End-to-end
(`autopilot.spec.ts`, browser in Tokyo and profile in New York, no Routine or Places setup, tomorrow
so the clock doesn't matter): a class 12:00-13:30 pushes Lunch after it with "Moved from 12:30pm";
dragging an Orbit event onto dinner's time moves dinner (desktop only); Lunch Skipped with its
Undo; "Leave ..., about 15 min" and "you'd be late" between two buildings; and a From Orbit fix
that ends an event earlier, with Undo restoring it. No test calls the real OpenRouteService.

Stage 6a (Areas, habits, Slipping and Me) adds suites at every level. Unit: habit cadences and
their text (`habit.test.ts`), the history window's weeks, hours per area and time-of-day buckets
(`insights-time.test.ts`, with the fall-back week in New York from a Tokyo browser and an event
crossing midnight and the week boundary), habit occurrences (`insights-habits.test.ts`), people's
whole-word name matches and last seen (`insights-people.test.ts`), the status templates
(`insights-status.test.ts`), the "Track it?" suggestion (`insights-track.test.ts`), the patterns
(`insights-patterns.test.ts`), Slipping and Me's summaries with archived areas and paused habits
(`insights-summaries.test.ts`), and the use cases with fakes (`habits.test.ts`,
`people-checklist.test.ts`, `track.test.ts`). Component: the area list and an area's page
(`areas.test.tsx`), Today's Slipping list (`slipping.test.tsx`) and Me's charts with their text
alternatives (`me.test.tsx`). Integration: the five new tables' RLS and deletion cascade
(`areas-me-rls.test.ts`), the repositories (`habit-repository.test.ts`,
`people-checklist-repository.test.ts`, `life-area-repository.test.ts`), the history read
(`insights-history.test.ts`) and the account export holding all five, for the user only, with
deletion leaving none of them (`account.test.ts`). End-to-end (`areas-me.spec.ts`, browser in Tokyo
and profile in New York): add "Gym", 3 times a week, on an area page; with the habit backdated 10
days by the service role it slips on Today, Plan books it with a "Scheduled: Gym, …" toast and its
block, and Undo removes it (the test waits on the Undo's own request, the one naming the event); add,
check and "Clear done" a checklist item across reloads; and, with events seeded in two areas last
week and this week, Me's "This week" bars show both areas' hours, and axe finds nothing on `/areas`,
an area page and `/me`. This week's events sit at fixed times from Monday 00:00 New York, so that test
skips only while the week is under 2 hours old. A slot on a later day is checked through the
service role, and Undo goes at once, before its toast hides.

Stage 6b (Ask Orbit and areas that learn) adds suites at every level. Unit: the guess order and its
thresholds (`area-guess.test.ts`, domain and application), Ask Orbit's request reader and planners
(`assistant-read.test.ts`, `assistant-free-time.test.ts`, `assistant-plan-day.test.ts`,
`assistant-decide.test.ts`), the ask use cases and action with fakes (`ask.test.ts`,
`ask-action.test.ts`; the AI request body is asserted to hold only the question, date, time, zone
and area names) and the account export with `areaExamples` (`account.test.ts`). Component: "Which
area?", the event editor's unsure banner and "Also counts for", the Ask Orbit sheet and the routine
suggestions. Integration: `area_examples` and the new event columns' RLS (`ask-orbit-rls.test.ts`),
the example repository (`area-example-repository.test.ts`), the local embedder
(`local-embedder.test.ts`) and the export holding `areaExamples` for the user only, without the
vectors, with deletion leaving none (`account.test.ts`). End-to-end (`ask-orbit.spec.ts`, desktop
and Pixel 7, browser in Tokyo, profile in New York, AI not configured): an area set by hand is
learned and a new event with the same title lands there; an unsure event asks under "Which area?"
on Today and "Other" moves its hours to the chosen area's page; the event editor shows "Orbit isn't
sure." and the guess answers it; "Plan my day tomorrow" previews the Inbox tasks, "Add all" books
them and Undo takes them back; "Can I go to the party saturday?" answers from seeded events with
"Go from 9pm to ..."; and Today streams Slipping and "Which area?", navigation away and back
works, and axe finds nothing on Today or the open Ask Orbit sheet. Plan my day asks for tomorrow so
the answer doesn't depend on how late the run is. No E2E calls a real AI.

## Commands

| Command                 | What it does                                           |
| ----------------------- | ------------------------------------------------------ |
| `pnpm test`             | Unit + component tests, once                           |
| `pnpm test:watch`       | Watch mode                                             |
| `pnpm test:coverage`    | With V8 coverage (`coverage/`)                         |
| `pnpm test:e2e:install` | Install Playwright Chromium and system dependencies    |
| `pnpm test:integration` | Integration suite (needs `pnpm db:start`)              |
| `pnpm test:e2e`         | Build-and-start the app, then run Playwright           |
| `pnpm typecheck`        | `next typegen && tsc --noEmit` (includes typed routes) |
| `pnpm check`            | typecheck, lint, format check, and tests               |

## What to test

- **Domain:** every invariant encoded in a schema refinement, every state-machine transition
  (allowed _and_ forbidden), and every pure calculation.
- **Time and calendar edge cases (required):** DST spring-forward and fall-back days; zones with
  skipped midnight; all-day exclusive ends; events spanning midnight or multiple days; zero-length
  and touching intervals; invalid zones; leap days; date-only deadlines in different zones.
- **Authorization (required):** for every use case that loads a record, a test where a different
  user requests it gets `not_found`, and an unauthenticated call gets `unauthenticated`.
- **Security regressions:** env secret guard, log redaction, headers present, error responses
  without details.
- **Components:** behavior and accessibility (`getByRole`, `aria-current`, accessible names), not
  markup snapshots.
- **E2E:** each primary route renders, navigation works on desktop and mobile, `/api/health`
  returns `200` with `Cache-Control: no-store`, and the security headers are set.

## Integration tests

- Run against `supabase start` (local Docker) with migrations applied from scratch.
- Create two users. For each table, assert that user B cannot select, insert, update, or delete
  user A's rows, and that `anon` cannot access anything.
- Assert that cross-owner foreign-key references are rejected.
- These tests are a separate CI job with the Supabase CLI. They need Docker but no external
  secrets.

## Conventions

- Test names state the behavior: `"rejects a life area name that is already in use"`.
- No real clock in domain tests: pass `now` explicitly. Use fixed instants.
- No network in unit or component tests.
- Fix flaky tests or quarantine them with an issue link. Playwright retries once in CI, but
  `failOnFlakyTests` fails the run when a test only passes on retry.
- Coverage is a signal, not a target. Thresholds are enforced only where coverage is cheap and
  meaningful: `src/modules/**/domain/**` and the env/logger/redaction modules (90% lines and
  functions, 85% branches; see `vitest.config.mts`). `pnpm test:coverage` fails below them.

## CI

`.github/workflows/ci.yml` runs on pushes to `main` and on pull requests. No job needs secrets.

| Job                 | Steps                                                                                      |
| ------------------- | ------------------------------------------------------------------------------------------ |
| `verify`            | `pnpm install --frozen-lockfile` → typecheck → lint → format:check → test:coverage → build |
| `e2e`               | Install Chromium → `pnpm test:e2e`; uploads the Playwright report on failure               |
| `audit`             | `pnpm audit --prod --audit-level=high`                                                     |
| `dependency-review` | Pull requests only; blocks newly introduced vulnerable dependencies                        |

`codeql.yml` runs CodeQL static analysis. `dependabot.yml` keeps npm packages and Actions current.
Every check is blocking: none is configured with `continue-on-error`.
