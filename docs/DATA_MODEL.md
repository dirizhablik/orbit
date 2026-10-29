# Data Model

The source of truth is the Zod schemas in `src/modules/*/domain/`
([ADR 0007](./adr/0007-zod-schemas-as-domain-source-of-truth.md)). This document summarizes them;
if the two disagree, the code is correct and this file needs fixing.

## Conventions

| Concept      | Representation                                                                                                                                          |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ids          | UUIDs branded per entity (`TaskId`, `UserId`, …) so different id types cannot be mixed up.                                                              |
| Ownership    | `OwnedEntityFields` = `ownerId: UserId`, `createdAt`, `updatedAt` on every user-owned record.                                                           |
| `Instant`    | ISO 8601 UTC string ending in `Z`. Maps to `timestamptz`.                                                                                               |
| `LocalDate`  | `YYYY-MM-DD` with no zone. Used for all-day items and date-only deadlines. Maps to `date`.                                                              |
| `LocalTime`  | `HH:MM` wall-clock time, always paired with a `TimeZoneId`.                                                                                             |
| `TimeZoneId` | IANA region name, validated and canonicalized (`america/new_york` → `America/New_York`) via `Intl`. Fixed offsets (`+05:00`, `Etc/GMT+5`) are rejected. |
| Ranges       | Half-open `[start, end)`. All-day end dates are exclusive.                                                                                              |
| `Priority`   | Integer 1 (lowest) to 5 (highest).                                                                                                                      |
| Text         | `TitleSchema` is trimmed, 1–200 characters. `NotesSchema` is ≤ 10,000 characters.                                                                       |
| Color        | `#RRGGBB`.                                                                                                                                              |

See [ADR 0004](./adr/0004-time-and-calendar-semantics.md) for the time semantics.

## Entities

### UserProfile (`profile`)

| Field                    | Notes                                                                                   |
| ------------------------ | --------------------------------------------------------------------------------------- |
| `id: UserId`             | Equals the auth provider's user id. Identity data (email) stays with the auth provider. |
| `displayName`            | 1–100 characters                                                                        |
| `timeZone: TimeZoneId`   | Default zone for planning and display                                                   |
| `preferences`            | `weekStartsOn` (monday/sunday), `timeFormat` (12h/24h), `theme` (system/light/dark)     |
| `onboardingStatus`       | `not_started` / `in_progress` / `completed`                                             |
| `createdAt`, `updatedAt` |                                                                                         |

The profile has no `ownerId`. It _is_ the user, and authorization compares `id` with the actor.

### LifeArea (`life-areas`)

`id`, owned fields, `name`, `kind` (academics, career, fitness, relationships, clubs, hobbies,
projects, wellbeing, custom), `color`, `description?`, `weight` 0–10 (0 = track only),
`sortOrder`, `archivedAt?`. `DEFAULT_LIFE_AREAS` offers eight suggested templates during
onboarding. They are not imposed.

### Commitment (`commitments`)

`id`, owned fields, `lifeAreaId`, `name`, `kind` (course, club, job, project, other), `status`
(active, paused, completed, archived), `color?`, `description?`, `startsOn?`, `endsOn?`.
**Invariant:** `startsOn ≤ endsOn` when both are set (both inclusive).

### Resource (`commitments`)

Discriminated by `kind`. All variants have `id`, owned fields, `commitmentId?`, and `title`.

- `url`: `url` (http/https only)
- `note`: `body`
- `file`: `storageKey`, `mimeType`, `sizeBytes`. File bytes live in private storage. The record
  never holds a public URL.

### Task (`tasks`)

| Field                               | Notes                                                                                                                                                     |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `title`, `notes?`                   |                                                                                                                                                           |
| `status`                            | `todo`, `in_progress`, `blocked`, `done`, `cancelled`                                                                                                     |
| `priority`                          | 1–5                                                                                                                                                       |
| `deadline?`                         | `{kind:"instant", at}` or `{kind:"date", date, timeZone}`. A deadline is when the task is due, not when work is scheduled.                                |
| `estimatedMinutes?`, `spentMinutes` | Remaining effort is derived (`remainingMinutes`), never stored.                                                                                           |
| `lifeAreaId?`, `commitmentId?`      |                                                                                                                                                           |
| `parentTaskId?`                     | One level of subtasks only. Self-parenting is rejected by the schema; "the parent has no parent" needs the parent record, so the M2 use case enforces it. |
| `completedAt?`                      | Set when entering `done`, cleared when leaving it (`transitionTask`).                                                                                     |

**Allowed status transitions:** `todo → in_progress | blocked | done | cancelled`;
`in_progress → todo | blocked | done | cancelled`; `blocked → todo | in_progress | cancelled`;
`done → todo`; `cancelled → todo`.

### CalendarEvent (`events`)

| Field                                | Notes                                                                                                                                |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| `title`, `description?`, `location?` |                                                                                                                                      |
| `timing`                             | `timed {start, end, timeZone}` with `start < end`, or `all_day {startDate, endDate}` with an exclusive end and `startDate < endDate` |
| `recurrence?`                        | `{ lines: string[] }`: 1–50 RFC 5545 lines (`RRULE`/`EXRULE`/`RDATE`/`EXDATE`), stored verbatim                                      |
| `recurringEventId?`                  | Set on a modified occurrence; points to its series                                                                                   |
| `availability`                       | `busy` / `free` / `tentative`                                                                                                        |
| `status`                             | `confirmed` / `tentative` / `cancelled`                                                                                              |
| `source`                             | `{provider:"orbit"}` or `{provider:"google", connectionId, externalCalendarId, externalEventId, etag?}`                              |
| `lifeAreaId?`, `commitmentId?`       |                                                                                                                                      |

Helpers: `blocksTime` (not cancelled and not free), `isExternalEvent`, and
`eventInstantRange(timing, viewerZone)`, which resolves all-day dates at local midnight in the
viewer's zone. External events are read-only mirrors in V1.

### Goal (`goals`)

`lifeAreaId?`, `title`, `description?`, `status` (active, paused, achieved, abandoned),
`priority`, `targetDate?` (soft), `measure?` `{unit, target > 0, current ≥ 0}`, `achievedAt?`.
`goalProgress` returns a value in [0, 1], or `null` when the goal has no measure.

### Routine (`routines`)

`lifeAreaId?`, `goalId?`, `title`, `notes?`, `durationMinutes > 0`, `optional`, `active`, and
`cadence`:

- `fixed`: `weekdays` (unique ISO 1–7, at least one), `startTime`, `timeZone`
- `flexible`: `period` (day/week/month), `minTimes ≤ maxTimes`, `preferredWeekdays`

### TimeBlock (`planning`)

`subject` (`{kind:"task", taskId}` or `{kind:"routine", routineId}`), `start < end`, `timeZone`,
`status` (scheduled, completed, skipped). Time blocks are created only by an explicit user action
or by applying an approved proposal.

### ProtectedTime (`planning`)

`label`, `lifeAreaId?`, `rule` (`once {range}` or `weekly {window, timeZone}`), `strength`
(`hard` = never suggest work; `soft` = suggest only with a warning).

### PlanningPreference (`planning`)

One record per user: `timeZone`, `workingWindows` (≤ 21 weekly windows), `bufferMinutes` ≤ 240,
`minSessionMinutes ≤ maxSessionMinutes` (each 5–480), `maxPlannedMinutesPerDay`, and
`lifeAreaWeights` (overrides keyed by area id, each 0–10).

### PlanningProposal (`planning`)

`status` (pending, approved, rejected, expired, superseded, applied); `changes` (1–100 items:
`create_time_block`, `move_time_block`, `remove_time_block`, `flag_conflict` (≥ 2 event ids), or
`defer_task`); `reasons` (1–20 items, each `{code, message}`); `confidence` 0–1; `generatedBy`
(planner version); `expiresAt`; `decidedAt?`; `appliedAt?`.

**State machine:** `pending → approved | rejected | expired | superseded`; `approved → applied`.
All other states are terminal. `decideProposal` refuses once `now ≥ expiresAt`.
[ADR 0005](./adr/0005-proposals-separate-from-schedule.md).

### CalendarConnection (`integrations`)

`provider` (`google`), `accountLabel` (personal data), `grantedScopes` (restricted to the read-only V1 scopes), `status` (active,
needs_reauth, revoked, error), `selectedCalendarIds`, `lastSyncedAt?`, `syncCursor?` (Google
`syncToken`, server-only), `lastErrorCode?`.

The full record stays server-side (it holds the sync cursor); clients receive
`CalendarConnectionViewSchema`, which omits `syncCursor`. **OAuth tokens are deliberately absent
from both.** They will live in a separate,
server-only, encrypted store (see THREAT_MODEL T-OAUTH-2). V1 scopes:
`calendar.calendarlist.readonly` and `calendar.events.readonly`.

## Relationships

```
auth.users 1─1 profile
user 1─* life_area 1─* commitment 1─* resource
life_area 1─* task / event / goal / routine / protected_time   (all optional links)
commitment 1─* task / event
goal 1─* routine
task 1─* task (one level of subtasks)
task|routine 1─* time_block
calendar_connection 1─* event (source.provider = google)
user 1─* planning_proposal ── changes reference time_block / task / event ids
```

## Planned Postgres mapping — **NOT yet migrated**

No tables exist. `supabase/migrations/` is intentionally empty until M1. This section is the
target design that M1 and M2 migrations will implement and review with the `orbit-db-migration`
skill.

**Every user-owned table:**

- `id uuid primary key default gen_random_uuid()`
- `owner_id uuid not null references auth.users(id) on delete cascade`
- `created_at timestamptz not null default now()`, `updated_at timestamptz not null default now()`
  maintained by a trigger
- `alter table … enable row level security;` in the **same migration** that creates the table
- Policies for `select`/`insert`/`update`/`delete` to role `authenticated` with
  `owner_id = (select auth.uid())` (`using` and `with check`). No policies for `anon`. With RLS
  enabled and no matching policy, access is denied by default.
- An index on `owner_id`, plus composite indexes for hot queries (below)
- Foreign keys to other user tables are composite (`(owner_id, x_id)`) or validated by trigger,
  so a record cannot reference another user's row

| Table                  | Notable columns and constraints                                                                                                                                                                                                               | Indexes                                                        |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `profiles`             | `id uuid pk references auth.users on delete cascade`, `time_zone text`, `preferences jsonb`, `onboarding_status` check                                                                                                                        | pk                                                             |
| `life_areas`           | `kind` check, `color` check `~ '^#[0-9a-fA-F]{6}$'`, `weight` check 0–10, `archived_at`                                                                                                                                                       | `(owner_id, sort_order)`                                       |
| `commitments`          | `life_area_id` fk, check `starts_on <= ends_on`                                                                                                                                                                                               | `(owner_id, life_area_id)`                                     |
| `resources`            | `kind` check, per-kind nullability checks, `storage_key` (private bucket)                                                                                                                                                                     | `(owner_id, commitment_id)`                                    |
| `tasks`                | `status` check, `priority` 1–5, `deadline_at timestamptz` / `deadline_date date` + `deadline_tz` (exactly one kind), `estimated_minutes`, `spent_minutes >= 0`, `parent_task_id`                                                              | `(owner_id, status, deadline_at)`, `(owner_id, commitment_id)` |
| `events`               | `timing_kind` check; `start_at`/`end_at`/`time_zone` or `start_date`/`end_date`; check `start < end`; `recurrence text[]`; `source_provider`; unique `(owner_id, connection_id, external_calendar_id, external_event_id)` for idempotent sync | `(owner_id, start_at)`, `(owner_id, start_date)`               |
| `goals`                | `status` check, `measure_*` columns with checks                                                                                                                                                                                               | `(owner_id, status)`                                           |
| `routines`             | `cadence jsonb` validated by the app, `duration_minutes > 0`                                                                                                                                                                                  | `(owner_id, active)`                                           |
| `time_blocks`          | subject task/routine (exactly one fk), check `start_at < end_at`, `status` check                                                                                                                                                              | `(owner_id, start_at)`                                         |
| `protected_times`      | `rule jsonb`, `strength` check                                                                                                                                                                                                                | `(owner_id)`                                                   |
| `planning_preferences` | `owner_id` as pk (one per user)                                                                                                                                                                                                               | pk                                                             |
| `planning_proposals`   | `status` check, `changes jsonb`, `reasons jsonb`, `confidence` 0–1, `expires_at`                                                                                                                                                              | `(owner_id, status, expires_at)`                               |
| `calendar_connections` | `provider` check, `status` check, `sync_cursor` (column privileges: not selectable by `authenticated`)                                                                                                                                        | `(owner_id, provider)`                                         |
| `oauth_tokens`         | **No policies for `authenticated`.** Only the server's elevated role can access it. Encrypted refresh token (app-level envelope encryption or Supabase Vault), `connection_id` fk on delete cascade                                           | `(connection_id)` unique                                       |

Decisions deferred to the migration milestones: JSONB versus normalized child tables for
`changes`; whether to use `pg_cron` for proposal expiry; and soft-delete versus hard-delete per
table (default is hard delete; see [SECURITY.md](./SECURITY.md) on retention).
