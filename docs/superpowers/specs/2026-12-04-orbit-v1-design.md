# Orbit v1: design

Status: approved by the developer · 2026-12-04

## 1. Intent

Orbit is a calm, whole-life planner for a university student. It shows the day and the week like a
calendar, puts the basics (meals, walking time, wind-down) on the calendar by itself and moves them
when plans change, and suggests the bigger things (studying, gym, friends) with a reason the student
can accept in one tap. It pulls in what already exists (Google Calendar, Canvas) so the student never
re-types their life.

**Why now.** The design was settled in a clickable prototype
(`~/.gstack/projects/dirizhablik-orbit/designs/design-system-20261203/preview-daily.html`, copied
into this repo as `docs/design/prototype.html`). The developer (a CS student) wants the real,
working product built first, so they can see the finished thing, use it on their own real week, and
then learn the codebase layer by layer and extend it themselves.

**Who.** v1 is used by one person, the developer, daily, with their real data. It is built as a
multi-user product from day one (each student's data is private and enforced by the database), so
it can open to other students later without a rewrite.

**Success.** The developer opens Orbit instead of Google Calendar each morning, sees their real
classes, Canvas deadlines and events, and trusts it enough to let it place meals and suggest how to
use free time.

## 2. Goals, non-goals, anti-goals

**Goals (v1)**
- Everything the prototype shows, working on real data (feature list in §5).
- Real Google Calendar (read-only) and Canvas (calendar feed) data.
- Natural-language add bar and Ask Orbit, powered by an LLM, with a rules-based path that works with
  no API key.
- Multi-user safe: per-user ownership checked in code and enforced by Postgres RLS; export and
  account deletion.
- Engineered to last: layered modules, typed boundaries, tests at every layer, CI, deployable.

**Non-goals (v1)**
- Writing back to Google Calendar (Orbit-created items live in Orbit only).
- Native mobile apps (the web app is responsive down to phone width).
- Group features, sharing, social.
- Training or fine-tuning models. Patterns are statistics; language understanding is an API call.
- Real-time push from Google (webhooks). Sync is pull-based (§7.4).
- Google app verification for public launch (later; see §9).

**Anti-goals** (would make v1 a failure even if it works)
- A "swamp": a new tab, dashboard or stats page per life area. Five tabs (Today, Week, Areas, Inbox,
  Me) plus Settings behind the avatar menu. Month is a toggle inside Week, not a tab.
- Orbit moving things the student didn't agree to, except the basics on autopilot, and every
  automatic move is visible ("Moved from 6:30pm") and undoable.
- Personal content (titles, notes, attendees, emails) in logs, telemetry or error reports.
- Looking generic or "AI-made". The prototype's look is the spec.

## 3. Constraints

- Orbit rules: `.claude/rules/architecture.md` (layers, import direction),
  `.claude/rules/privacy-security.md` (ownership + RLS, no personal content in logs, secrets
  server-only, least OAuth scopes, deletion removes everything).
- Stack (decided): TypeScript (strict), Next.js App Router, React, Tailwind + shadcn/ui, Zod,
  Supabase (Postgres, Auth, RLS), Vitest, Playwright, GitHub Actions, Vercel, Sentry.
- Local dev runs on Docker (installed). Supabase CLI is added as a dev dependency.
- Accounts the developer creates (free tiers): Supabase, Google Cloud (OAuth client), Vercel.
  Anthropic API key comes later; everything must work without it.
- Vercel Hobby cron runs at most once per day, so frequent sync can't rely on Vercel cron.
- Google OAuth app in "Testing" status expires refresh tokens after 7 days. See §9.

## 4. Approaches considered

| | Shape | Trade-off |
|---|---|---|
| **A (picked)** | One Next.js app (UI + server-side API + background jobs) on Supabase Postgres, modular monolith with strict layers | One language, one deploy, cheapest to host; the layers live inside one app rather than separate services. Scales to thousands of students (small per-user data). A Python service can be added later behind the scheduler port if heavy optimization or ML is ever needed. |
| B | React (Vite) + FastAPI (Python) + Supabase + Docker, the GenerateNU / Orion shape | Familiar to the developer; Python for AI. Two languages, types duplicated across the API, two deploys, discards the existing TypeScript plan. Pays off with separate teams or heavy data processing, which Orbit doesn't have. |
| C | Next.js frontend + separate TypeScript API service + worker in one pnpm monorepo | Explicit service boundary, shared types. More infrastructure than one builder needs; A can be split into C later because the layers already separate cleanly. |

The developer picked **A** after confirming it has real backend, database and AI layers, and that
the scheduling math and LLM calls fit comfortably in TypeScript.

## 5. Product scope (v1)

The prototype is the behavioral and visual spec. Each item below works on real data.

**Today**
- Day timeline (8am–midnight, 1px/min equivalent), real events, tasks, Orbit-placed basics.
- Now strip: current block, time left, what's next, when to leave.
- ‹ Today › to browse any day; past days are editable to record what actually happened: Orbit
  items and basics move freely; synced events take done / skipped / actual times through
  `event_overlays` and never change in Google or Canvas.
- Free gaps with "What should I do?" (free-time picker).
- Side column: From Orbit notices (paged, each with one-tap actions and a reason), Not scheduled
  yet (drag into a slot or Schedule = first slot that fits), Due from Canvas, Slipping habits.
  (Amended by the Stage 5 spec §7: From Orbit notices show with Ask Orbit off, since they are rules;
  Slipping habits arrive in Stage 6 with habits on Areas.)
- Re-plan motion: blocks glide to new spots; moved basics say "Moved from X" / "Fit in by Orbit";
  respects reduced motion.

**Week**
- 7-day grid, any week, drag to move across days, resize, click/drag to create, Due row, Inbox tray
  (drag onto a day), click a day name to open it in Today.
- Week | Month toggle. Month shows only exams, deadlines and big events; click a day to open it.

**Areas** — life areas (school, taekwondo, dance, gym, career, friends, hobbies + custom), each with
what the prototype shows: upcoming items, hours this week, checklists, habits with their cadence, a
short written status ("Six steady weeks…"), and the area-specific lists the prototype has: an
applications tracker for Career (company, role, stage, next step) and a People list for Friends
(person, usual cadence, last seen). The written status comes from templates filled with real numbers;
when Ask Orbit is on, the LLM may reword it. No per-area stats pages. (Amended by the Stage 6a
spec §7: the per-area lists are People (any area) and Checklists; the applications tracker is
dropped, since applications are tasks with due dates; Courses aren't a separate table, since Coming
up shows Canvas due items. Amended by the Stage 6b spec §7: an event can have one "also" area; areas
are guessed from the user's own sorted events, People and a local embedding model, and unsure
guesses ask on Today. Hours count fully on Areas pages and half per area in Me.)

**Inbox** — things added without a time; Orbit suggests a slot for each; drag or one-tap to
schedule.

**Me** — weekly recap, goals (a square per week), patterns Orbit noticed, each with its source
("From 6 weeks of your calendar"). (Amended by the Stage 6a spec §7: Me adds 8-week trends and a
time-of-day heatmap; patterns come from events, tasks, basics and the suggestion log; enjoyment is
out of v1 for now.)

**Settings** (avatar menu, not a tab) — Routine (meals, walk times, bed/up, snack before practice,
late dinner after practice, protected time, "nothing heavy after 10pm"; "Orbit noticed" suggestions
to confirm), Places (named places and walk minutes between them), Connections (Google Calendar,
Canvas: what Orbit can and can't do, connect/disconnect, last sync), Data and privacy (Ask Orbit
on/off, export, delete account). (Amended by the Stage 5 spec §7: "Orbit noticed" suggestions move
to Stage 6; Places' walking minutes come from a map service, OpenRouteService, when a key is set
and Home is set, otherwise an estimate, and the student can fix any. Amended by the Stage 6a spec
§7: "Orbit noticed" routine suggestions move to Stage 6b. Amended by the Stage 6b spec §7: they cover
meal times.)

**Add bar + Ask Orbit**
- Add bar parses "gym sunday 10am 1h", "reply to dance captain", questions ("what should I do with
  my free time?") and shows a live preview of where it will go before Enter.
  The preview also draws the proposed block on the calendar when its day is shown. A typed time
  that overlaps an event is scheduled anyway, with an "Overlaps …" warning. (Amended by the Stage 4b spec §7.)
- Ask Orbit answers with actions the student can apply in one tap (free-time picker: 3 options for a
  slot and mood, each with a reason, plus what doesn't fit and why).
- With an API key and Ask Orbit on: LLM understands free-form text. Without: rules-based parser and
  canned planners (as in the prototype). (Amended by the Stage 6b spec §7: Ask Orbit answers
  `free_time`, `should_i`, `fit_new`, `plan_day` and `week_recap`; AI only turns text into a request.)

**Autopilot (basics)** — meals (3 a day, within allowed windows, nearest free half hour to usual
time), snack before practice, late dinner after practice, walks/leave times between places,
wind-down before bed. Computed, not stored; the student's overrides (moved, skipped, eaten) are
stored. Bigger things are suggestions only. (Amended by the Stage 5 spec §7: "snack before practice"
and "late dinner after practice" are general behaviors: a late dinner when dinner can't fit, and a
snack offered when a meal can't fit or is skipped.)

## 6. Architecture

Modular monolith, as in `reference/m0-foundation` `docs/ARCHITECTURE.md`, which becomes the starting
point of `main` (§10).

```
Browser (React client components, optimistic UI)
   │ server actions / route handlers (Zod-validated)
   ▼
Next.js server
   ├─ Presentation   src/app, src/components
   ├─ Application    src/modules/<m>/application   use cases, ports, authorization
   ├─ Domain         src/modules/<m>/domain        pure logic: scheduler, basics, notices, patterns
   └─ Infrastructure src/infrastructure            Supabase repos, Google + Canvas adapters, LLM adapter, crypto, logging
   ▼
Supabase Postgres (RLS on every user table) + Supabase Auth
```

### 6.1 Modules

Reuse the reference modules (`shared`, `profile`, `life-areas`, `commitments`, `tasks`, `events`,
`goals`, `routines`, `planning`, `capture`, `integrations`) and add:

- `basics` (domain): `planBasics(day, routine, places, overrides, now)` → meals, snack, late
  dinner, walks/leave times, wind-down. Pure; port of the prototype's `planBasics`.
- `notices` (domain): rule generators that produce From Orbit notices (no time for dinner, call runs
  past "nothing heavy after 10pm", slot open for a slipping habit, …) with id, title, body, actions.
- `insights` (domain): patterns and recap from history (cadence of habits, on-time rate, hours per
  area). Plain statistics.
- `assistant` (application): `LanguageModel` port; use cases `interpretAddText`, `askOrbit`,
  `suggestForFreeSlot`. Rules-based implementations live in domain (`capture` parser, free-time
  ideas); the LLM adapter is infrastructure.

### 6.2 Data model (Postgres)

Every user table has `owner_id uuid not null references auth.users on delete cascade`, RLS
`to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid())`,
`created_at`, `updated_at`.

- `profiles` (id = user id): display name, time zone, preferences, onboarding status, `ai_enabled`.
- `life_areas`: name, kind, color, sort order, archived_at.
- `routine_settings`: one row per user, JSON validated by Zod (meal times and windows, bed/up,
  snack, late dinner, protected times, heavy-after cutoff). Settings → Routine edits it. (Named so it
  doesn't clash with the reference `routines` module, which becomes habits below.)
- `habits` (the reference `routines` module): area, title, target cadence (every N days or N per
  week), how it's counted (`events` matching the area + an optional title keyword, `checkoff`, or
  both), linked goal. Declared by the student; Orbit may *suggest* one from history ("You've done
  taekwondo 6 weeks in a row. Track it?") and the student confirms. Slipping, streaks and Me's
  squares read from this.
- `people` (Friends area): name, usual cadence, last seen (from events with them, or set by hand).
- `applications` (Career area): company, role, stage, next step, next date.
- `places`, `place_walks` (minutes between two places).
- `events`: Orbit-native and synced events. `source` (`orbit` | `google` | `canvas`),
  `external_id`, `etag`, `calendar_id`, timed (`start_at`, `end_at`, `time_zone`) or all-day
  (`start_date`, `end_date` exclusive), `title`, `notes`, `location`/`place_id`, `life_area_id`,
  `recurrence` (RFC 5545 lines for Orbit-native weekly repeats), `cancelled`, `done`. Unique
  `(owner_id, source, external_id)` for idempotent upserts. Synced rows are read-only in the UI
  ("Set by Google Calendar. Change it there.").
- `event_overlays`: Orbit's own notes on a synced event, keyed by `(owner_id, source, external_id,
  occurrence start)` so they survive re-sync: area override, done / skipped, actual start and end
  (what really happened), private note. The Google or Canvas data stays read-only; the overlay is
  Orbit's. This is how a synced event gets a different area and how past synced events are
  corrected.
- `calendar_sources`: each connected Google calendar (id, name, color, included yes/no, default
  life area, sync token). Canvas has one source with default area School.
- `tasks`: title, area, `estimate_minutes`, due (instant or date + zone), status, source
  (`orbit` | `canvas`), external id. `events.task_id` links a task's one block; "needs a time" is
  derived (no inbox flag). (Amended by the Stage 4a spec §7.)
- `basic_overrides`: (date, basic kind/name) → moved time, skipped, eaten.
- `notice_dismissals`: notice id + date.
- `suggestion_log` (starts in Stage 5, not 4; amended by the Stage 4a spec §7): what the student
  did with each suggestion: kind (e.g. `habit_slot`, `free_time_idea`, `meal_fix`, `inbox_slot`),
  area, the slot's weekday and hour, outcome (`accepted` | `dismissed` | `ignored`), date. Never
  titles or other content. `insights` reads it so Orbit learns what the student says yes to (e.g.
  stop offering gym on Fridays if it's always dismissed). Deleted with the account like everything
  else.
- `goals`, `checklist_items` (per area).
- `connections`: provider, status, last sync, error code; **secrets in `connection_secrets`**
  (encrypted refresh token / Canvas feed URL), readable only by server code with the service role;
  RLS denies all to `authenticated`.

**How synced events get an area:** the calendar's default area (chosen when connecting; Orbit
pre-fills it from the calendar name, e.g. "Dance team calendar" → Dance), then title keyword rules
(the prototype's `AREA_WORDS`), then any `event_overlays` override the student set by tapping the
event. Canvas items are School, with the course code shown.

**Dropped from the reference:** stored `planning_proposals` / `time_blocks` (ADR 0005) and the
`commitments` table. Suggestions in v1 are computed when shown; accepting one creates an event or
places a task, with undo. ADR 0005 is marked superseded by this doc; a stored-proposal model can
come back if multi-step planning ("Plan my week") needs it.

Time semantics follow ADR 0004 (instants in UTC, all-day as local dates, recurrence expanded in the
event's zone, half-open ranges, domain never reads the clock).

### 6.3 Background work

- **Sync on open:** when the app loads and the last sync is older than 5 minutes, a server action
  syncs Google and Canvas for that user (incremental: Google `syncToken`, Canvas feed ETag /
  If-Modified-Since). The UI shows the cached data immediately and updates when sync finishes.
- **Sync now** button in Connections.
- **Daily job** (Vercel cron, once a day) syncs all connected users and recomputes insights.
- Sync is idempotent (upsert by provider id + etag) and retry-safe. Errors are stored on the
  connection as codes and shown in plain words in Settings.

## 7. Key decisions

7.1 **Auth.** Supabase Auth with Google sign-in (primary) and email magic link (fallback). Sign-in
asks only for identity scopes. Calendar access is requested separately, when the student presses
Connect Google Calendar (incremental consent). Scopes: `calendar.calendarlist.readonly` (to list
the student's calendars) and `calendar.events.readonly` (to read events). Both read-only; no write
scope. Connections shows a per-calendar picker (include or not, default area).

7.2 **Google Calendar.** Server-side OAuth (authorization code + PKCE), refresh token encrypted with
AES-256-GCM (key in a server-only env var), events fetched with `singleEvents=true` for a rolling
window (8 weeks back, 26 weeks ahead) per included calendar, with one incremental sync token per
calendar after the first pull. Disconnect
revokes the token at Google and deletes the synced events.

7.3 **Canvas.** The student pastes their Canvas **Calendar Feed** URL (Canvas → Calendar → Calendar
Feed). Works at any school, no admin approval. Stored encrypted; fetched server-side; parsed as
iCal. Assignments become tasks with due dates (source `canvas`); course events become events.
Submission status isn't in the feed, so "done" is the student's check-off in Orbit. Canvas API
tokens are a later option.

7.4 **AI.** `LanguageModel` port with an Anthropic adapter (Claude). The LLM only turns text into
structured drafts (Zod-validated); Orbit's own scheduler decides placement; the UI always shows a
preview the student confirms. Context sent to the model is minimal (the text, the relevant day's
busy slots, area names). Requires `ANTHROPIC_API_KEY` (server-only) **and** the user's Ask Orbit
switch. With either missing, the rules-based path runs and nothing is sent anywhere. Model ids live
in config, not code.
(Amended by the Stage 6b spec §7: the `LanguageModel` port is provider-neutral and its adapter speaks
the OpenAI-compatible format (`AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL`, `AI_PROVIDER_NAME`,
`AI_NO_TRAINING`), with Gemini the first provider configured. The context sent is the question,
local date and time, zone and area names only: no busy slots or titles. LLM rewording of status text
is dropped from v1.)

7.5 **Scheduler.** Pure TypeScript functions: free-gap finding, first-fit placement, nearest-slot
for basics, lane layout for overlaps, scoring for free-time ideas. Deterministic, unit-tested,
behind a planning port so a heavier optimizer (or a Python service) can replace it later.

7.6 **Design system.** Port the prototype's tokens to Tailwind/CSS variables: warm gray page
`#f6f6f4`, white surfaces, ink `#1a1d24`, line `#e4e4e0`, area colors, red only for overdue.
General Sans self-hosted via `next/font/local` (Fontshare license allows it). Classic tinted
calendar blocks. Orbit mark (planet, ring, moon) as logo and now-marker. shadcn/ui primitives
restyled to match; no default shadcn look.

7.7 **Client state.** Server Components load the week; calendar interactions are client components
with optimistic updates through server actions; undo via toasts. No global client store unless a
second real use appears.

7.8 **Privacy.** Logs and Sentry carry ids and error codes only (reuse the reference `redact()`
logger). Export = JSON of all owned rows. Delete account = revoke Google token, delete auth user
(cascades every table), sign out.

## 8. Stages

Each stage ends with something the developer can open and use, merged to `main` from its own branch
after the developer approves it. Each stage gets its own plan (superpowers:writing-plans).

1. **Foundation.** Start `main` from the reference foundation, restyle the shell to the prototype
   (top tabs, avatar menu, add bar), local Supabase, sign-in (Google + magic link), profile, life
   areas, RLS template + two-user integration tests, export, delete account. *Usable:* sign in and
   see an empty, real Orbit.
2. **Your real data.** Connections: Google Calendar (OAuth, sync) and Canvas feed; sync on open,
   Sync now, daily job. *Usable:* your real week appears.
3. **Calendar views.** Today (timeline, now strip, day browsing), Week (any week, Due row), Month
   toggle; read-only first, then create/move/resize/delete Orbit events with undo and re-plan
   motion. *Usable:* Orbit replaces Google Calendar for looking at your week.
4. **Tasks and Inbox.** Tasks, Not scheduled yet, Due from Canvas, Inbox with suggested slots,
   drag/Schedule, rules-based add bar with live preview. *Usable:* plan your week in Orbit.
   (Amended by the Stage 4b spec §7: the add bar creates tasks only; plain events from it are not in v1's Stage 4.)
5. **Autopilot and notices.** Routine and Places settings, `planBasics`, overrides, From Orbit
   notices, Slipping. *Usable:* meals and leave times show up and move by themselves.
   (Amended by the Stage 5 spec §7: Slipping moves to Stage 6, with habits on Areas.)
6. **Ask Orbit, Areas, Me.** Free-time picker, LLM adapter behind the switch (lights up when a key
   is added), Areas, Me (recap, goals, patterns). *Usable:* the whole prototype, real.
   (Amended by the Stage 6a spec §7: Stage 6 is split into 6a (Areas, habits, Slipping, Me) and
   6b (Ask Orbit, LLM adapter, routine suggestions). Amended by the Stage 6b spec §7: 6b is Ask Orbit,
the AI adapter, smarter areas, routine suggestions and 6a's leftovers.)
7. **Ship.** Vercel deploy (staging + production), Sentry with redaction, Playwright E2E for the
   main flows, CI on GitHub Actions, CSP with nonces. *Usable:* Orbit at a real URL on your phone.

## 9. Risks and how they're handled

- **Google token expiry in Testing mode.** Publish the OAuth app as "In production" (unverified):
  the developer sees Google's "unverified app" warning once and refresh tokens stop expiring weekly.
  Allowed up to 100 users for sensitive scopes without verification. Verification is a pre-launch
  task for other students, not v1.
- **Sync correctness** (recurring events, all-day, time zones, cancelled occurrences): covered by
  fixture-based tests from real-shaped Google and iCal payloads (no personal data in fixtures).
- **Scope size.** Seven stages; each is planned and approved separately, so v1 can be cut after any
  stage and still be a working app.

## 10. Repository and learning model

- `main` resets onto the reference foundation (tooling, ESLint layer boundaries, env checks, domain
  modules, ADRs). The developer's `learn/` scripts are kept. Their `src/modules/tasks/domain/task.ts`
  is superseded by the reference `tasks` module (it stays in git history).
- The old `prototype/index.html` (rejected look) is removed; `docs/design/prototype.html` is the
  current visual spec.
- `CLAUDE.md` and the mentor-mode memory are rewritten: Claude builds v1 with tests; after each
  stage there is a walkthrough of what was built and why; new features after v1 are written by the
  developer and reviewed by Claude.

## 11. Calls made for the developer to check

Settled by Claude after the builder check, open to correction:
- Synced events get areas from a per-calendar default, then keyword rules, then a tap-to-change
  overlay (§6.2).
- Habits are declared (Orbit can suggest them from history) and counted from matching events
  and/or check-offs (§6.2).
- Areas includes the prototype's applications tracker and People list; area status text is
  templated, optionally reworded by the LLM (§5).
- ADR 0005 (stored proposals) and `commitments` are dropped for v1 (§6.2); suggestions are
  computed when shown, with a content-free `suggestion_log` of outcomes (added at the developer's request).
- Google scopes are calendar-list read + events read, with a per-calendar picker (§7.1).
- Past synced events are corrected through an overlay, never edited at the source (§6.2).
- Light theme only in v1 (the reference's dark mode is dropped; the prototype is light).
- Single time zone per profile.

## 12. Left to the builder

Exact component breakdown, file names inside modules, SQL details beyond §6.2, test file layout,
UI copy beyond the prototype, the free-time idea scoring weights, sync window sizes within reason,
and which shadcn primitives to use, as long as the layer rules, privacy rules and the prototype's
look and behavior hold.
