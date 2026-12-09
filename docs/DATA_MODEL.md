# Data Model

The source of truth is the Zod schemas in `src/modules/*/domain/`
([ADR 0007](./adr/0007-zod-schemas-as-domain-source-of-truth.md)). This document summarizes them;
if the two disagree, the code is correct and this file needs fixing.

> **v1 data model:** see [the v1 design spec](superpowers/specs/2026-12-04-orbit-v1-design.md).
> Commitments, resources, time blocks and planning proposals below were dropped (§6.2).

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
| `preferences`            | `weekStartsOn` (monday/sunday), `timeFormat` (12h/24h)                                  |
| `onboardingStatus`       | `not_started` / `in_progress` / `completed`                                             |
| `createdAt`, `updatedAt` |                                                                                         |

The profile has no `ownerId`. It _is_ the user, and authorization compares `id` with the actor.

### LifeArea (`life-areas`)

`id`, owned fields, `name`, `kind` (academics, career, fitness, relationships, clubs, hobbies,
projects, wellbeing, custom), `color`, `description?`, `weight` 0–10 (0 = track only),
`sortOrder`, `archivedAt?`. `DEFAULT_LIFE_AREAS` offers eight suggested templates during
onboarding. They are not imposed.

### Task (`tasks`)

| Field                                        | Notes                                                                                                               |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `title`                                      | 1–500 characters when the user writes it (`TaskTitleSchema`); Canvas sync stores the assignment's title             |
| `lifeAreaId?`                                | A Canvas task with none resolves its calendar's default area (`taskAreaId`)                                         |
| `estimateMinutes?`                           | 15–480 in 15-minute steps; null means 60 (`taskLength`). The add bar sets 30 for `call`, `email`, `text` or `reply` |
| `due?`                                       | `{kind:"instant", at}` or `{kind:"date", date, timeZone}`. When the task is due, not when work is scheduled         |
| `status`, `completedAt?`                     | `todo`, `in_progress`, `blocked`, `done`, `cancelled`; `done` and `cancelled` are closed                            |
| `source`, `calendarSourceId?`, `externalId?` | `orbit` or `canvas`; a Canvas task keeps its feed and Canvas id                                                     |
| `block?`                                     | Read-only: the event linked by `events.task_id` (`eventId`, `start`, `end`)                                         |

"Needs a time" is derived, not stored: an open task with no block, or whose block has ended
(missed, "Was planned …"). The Inbox, Today's "Not scheduled yet" and Week's tray list these.

### StoredEvent (`events`)

Every event is Orbit's own, whatever imported it (`stored-event.ts`).

| Field                          | Notes                                                                                                                                |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| `title`, `notes?`, `location?` |                                                                                                                                      |
| `meetingLink?`                 | An `http://` or `https://` join link, ≤ 2,048 characters (`MeetingLinkSchema`); anything else, such as `javascript:`, is refused     |
| `timing`                       | `timed {start, end, timeZone}` with `start < end`, or `all_day {startDate, endDate}` with an exclusive end and `startDate < endDate` |
| `busy`, `cancelled`            | A cancelled row is an exception that removes one occurrence of its series                                                            |
| `rule?`                        | Series only: the repeat rule (`recurrence.ts`)                                                                                       |
| `recurringEventId?`            | Exceptions only: the series this row overrides                                                                                       |
| `originalStart?`               | Exceptions only: the occurrence replaced; an instant for timed, a date for all-day                                                   |
| `lifeAreaId?`, `areaSetByUser` |                                                                                                                                      |
| `taskId?`                      | The task this event is the block of (at most one block per task)                                                                     |

Helper: `eventInstantRange(timing, viewerZone)`, which resolves all-day dates at local midnight in
the viewer's zone. Imported events are ordinary Orbit events; sync never changes them after the first import.

### Goal (`goals`)

`lifeAreaId?`, `title`, `description?`, `status` (active, paused, achieved, abandoned),
`priority`, `targetDate?` (soft), `measure?` `{unit, target > 0, current ≥ 0}`, `achievedAt?`.
`goalProgress` returns a value in [0, 1], or `null` when the goal has no measure.

### Routine (`routines`)

`lifeAreaId?`, `goalId?`, `title`, `notes?`, `durationMinutes > 0`, `optional`, `active`, and
`cadence`:

- `fixed`: `weekdays` (unique ISO 1–7, at least one), `startTime`, `timeZone`
- `flexible`: `period` (day/week/month), `minTimes ≤ maxTimes`, `preferredWeekdays`

### ProtectedTime (`planning`)

`label`, `lifeAreaId?`, `rule` (`once {range}` or `weekly {window, timeZone}`), `strength`
(`hard` = never suggest work; `soft` = suggest only with a warning).

### PlanningPreference (`planning`)

One record per user: `timeZone`, `workingWindows` (≤ 21 weekly windows), `bufferMinutes` ≤ 240,
`minSessionMinutes ≤ maxSessionMinutes` (each 5–480), `maxPlannedMinutesPerDay`, and
`lifeAreaWeights` (overrides keyed by area id, each 0–10).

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
user 1─* life_area

life_area 1─* task / event / goal / routine / protected_time   (all optional links)
goal 1─* routine
task 1─0..1 event (its block: events.task_id)
calendar_connection 1─* event (source.provider = google)
```

## Postgres mapping

**Migrated (Stage 1)**, in `supabase/migrations/20261204000000_profiles_and_life_areas.sql`:

- `profiles`: `id` (pk, references `auth.users` on delete cascade), `display_name` (1-100 chars),
  `time_zone`, `week_starts_on`, `time_format`, `onboarding_status`, `ai_enabled` (default false),
  timestamps. A trigger on `auth.users` creates the row at sign-up. Policies: owners select and
  update only; `authenticated` has no insert or delete grant.
- `life_areas`: owned table with `kind`, `color`, `weight` 0-10, `sort_order`, `archived_at`.
  Unique active name per owner (case-insensitive) and an `(owner_id, sort_order)` index. Full
  select/insert/update/delete policies for owners.
- Both tables enable RLS in the same migration, `anon` has no access, and `updated_at` is kept by
  a trigger.

**Migrated (Stage 2)**, in `supabase/migrations/20261205000000_connections_and_synced_items.sql`.
Every table is owned (`owner_id` on delete cascade), has RLS with owner policies to
`authenticated` (except `connection_secrets`: RLS on, no policies, service role only), and links to other user rows through same-owner composite foreign keys
`(owner_id, x_id)`:

- `connections`: one per `(owner_id, provider)`, `provider` `google | canvas`, `status`
  `active | needs_reauth | error`, `account_label` (personal data), `last_synced_at`,
  `last_error_code`, and `sync_started_at` (the sync lease). No tokens.
- `connection_secrets`: one per connection (on delete cascade). OAuth tokens or the Canvas feed
  link, encrypted by the app (`ciphertext`, `iv`, `auth_tag`, `key_version`). **No policies**:
  only the service role reads or writes it.
- `calendar_sources`: the calendars of a connection (Google calendars; one `feed` row for Canvas),
  unique `(connection_id, external_id)`. `included`, `color`, `time_zone` (the Google calendar's
  zone; null for Canvas), `default_life_area_id` (set null when the area goes), and the sync state
  `sync_token` (Google), `etag` (Canvas) and `window_pulled_at` (the last full Google window pull;
  a pull older than 7 days is redone, so the −8/+26-week window rolls forward).
- `events`: every event is Orbit's own, imported or not. Exactly one timing shape,
  `start_at`/`end_at`/`time_zone` or `start_date`/`end_date` (exclusive end); `busy`, `cancelled`,
  `life_area_id`. `recurrence` is one stored RRULE line (series), expanded at read time. An
  exception to a series has `recurring_event_id` (composite FK `(owner_id, recurring_event_id)`,
  cascade) and its original start (`original_start_at` or `original_start_date`, matching its own
  timing); a row is a series or an exception, never both; one exception per original start (the
  keys `events_exception_at_key` / `events_exception_date_key` are `deferrable initially immediate`;
  `apply_series_edit` defers them so a write list can re-key exceptions onto each other's slots).
  A series can be stopped at an occurrence: its rule gets an UNTIL (the end of the day before, in
  its zone, or that date for all-day), its exceptions from that date on are deleted, and the chosen
  occurrence becomes a new one-off row; stopped at the first occurrence, the series row itself drops
  its rule. A one-off gains a rule in place: the same row gets `recurrence` (its start moves to the
  rule's first date if the rule skips it), so its id stays.
  `area_set_by_user` marks a user-chosen area. `meeting_link` (Google's `hangoutLink` on import, or
  set in the card) has the check `events_meeting_link_shape`: `^https?://\S+$`, case-insensitive,
  ≤ 2,048 characters. A trigger (`events_set_updated_at`) keeps an automatic `life_area_id` write
  from bumping `updated_at`. **Edited** means `updated_at > created_at`: any user edit, and every
  event brought back by Undo (`restore_event`). Only an unedited event (`updated_at = created_at`)
  can be replaced by `import_events`. No provider columns. Indexes `(owner_id, start_at)` and
  `(owner_id, start_date)` serve the agenda.
- `imports`: the "seen" table. One row per Google or Canvas id ever imported or skipped:
  `provider`, `calendar_external_id`, `external_id` (unique per owner), `ical_uid` (cross-calendar
  duplicates), `calendar_name`, `calendar_source_id` and `event_id` (both set null when the source
  or event goes). RLS for owners; `authenticated` may only update `event_id`,
  `calendar_source_id` and `calendar_name`.
- `import_events(p_owner, p_events, p_imports, p_replace)`: writes one sync batch in a transaction
  under a per-owner advisory lock. It skips already-seen keys, inserts series and one-offs before
  exceptions, deletes only unedited events listed in `p_replace`, and returns the count. Security
  invoker: a signed-in caller acts only for themselves; with no session only the service role
  (daily job) may call it.
- `restore_event(p_event, p_import_id)`: Undo of a deleted one-off. Re-inserts the row with its id
  for the signed-in caller (the JSON's `owner_id` is ignored; no rule or series columns), with
  `updated_at = now()` and `created_at` before it, so it counts as edited and a later import never
  replaces it. Re-links its `imports` row when that row's `event_id` is still null. Security
  invoker, `authenticated` only. Deleting a series date never deletes a row: its exception gets
  `cancelled = true`.
- `apply_series_edit(p_writes)`: applies an ordered list of `insert` / `update` / `delete` writes to a
  repeating series and its exceptions in one transaction (any failure changes nothing). Owner is
  `auth.uid()`: the JSON's `owner_id` is ignored, an update or delete of a row that isn't the
  caller's raises `P0002`. An update changes only the keys present. Inserted and updated rows count
  as edited; an insert keeps its `created_at` (Undo) and re-links its `importIds` imports rows
  (the owner's, `event_id` null only). Security invoker, `authenticated` only.
  Design decision: a series Undo sends back writes the client holds, so the function trusts a
  write list only within the caller's own data: the owner filter, the composite foreign keys
  (`owner_id` with the series and the life area) and the check constraints bound what it can do.
- `tasks`: Canvas assignments and the user's own tasks. `source` `orbit | canvas`; due is nothing,
  an instant (`due_at`), or a local date with its zone (`due_date` + `due_time_zone`); `status`,
  `completed_at`, `life_area_id`, and the same source consistency rule as `events`.
- Disconnecting revokes Google access (best effort), then deletes the connection; its secret, its
  calendar sources and its Canvas due items (tasks) go with it. Imported events stay, and so do
  their `imports` rows (`calendar_source_id` set to null), so reconnecting imports nothing twice.
  Deleting the account cascades from `auth.users`.

**Migrated (Stage 4a)**, in `supabase/migrations/20261211000000_tasks_inbox.sql`:

- `tasks.estimate_minutes` (null, or 15–480 and a multiple of 15) and `unique (owner_id, id)`, the
  target of the link below.
- `events.task_id`: the block of a task. Composite FK
  `(owner_id, task_id) → tasks(owner_id, id) on delete set null (task_id)`, so deleting a task
  keeps its block as a plain event; the unique partial index `events_task_id`
  (`where task_id is not null`) allows one block per task. `restore_event` carries `task_id` back
  on Undo.
- Column-level update grants on `tasks`: `authenticated` may update only `title`, `life_area_id`,
  `estimate_minutes`, `due_at`, `due_date`, `due_time_zone`, `status` and `completed_at`, never
  `source`, `external_id`, `calendar_source_id` or `owner_id`.
- `upsert_synced_tasks(p_rows)`: Canvas sync's upsert, on conflict
  `(owner_id, calendar_source_id, external_id)`. It updates only the title and due columns, so a
  user's estimate, status and area survive a re-sync (PostgREST's upsert would set every column,
  which the grants refuse). Owner is `auth.uid()`; returns the row count. Security invoker,
  `authenticated` only.

**Later stages** implement the remaining tables below. Rules for every user-owned table:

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

| Table                  | Notable columns and constraints                                                                                                                                                                                                                                            | Indexes                                          |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `profiles`             | `id uuid pk references auth.users on delete cascade`, `time_zone text`, `preferences jsonb`, `onboarding_status` check                                                                                                                                                     | pk                                               |
| `life_areas`           | `kind` check, `color` check `~ '^#[0-9a-fA-F]{6}$'`, `weight` check 0–10, `archived_at`                                                                                                                                                                                    | `(owner_id, sort_order)`                         |
| `events`               | `timing_kind` check; `start_at`/`end_at`/`time_zone` or `start_date`/`end_date`; check `start < end`; `recurrence text` (one RRULE line); `recurring_event_id` + original start for exceptions; `area_set_by_user`; no provider columns (imports are tracked in `imports`) | `(owner_id, start_at)`, `(owner_id, start_date)` |
| `goals`                | `status` check, `measure_*` columns with checks                                                                                                                                                                                                                            | `(owner_id, status)`                             |
| `routines`             | `cadence jsonb` validated by the app, `duration_minutes > 0`                                                                                                                                                                                                               | `(owner_id, active)`                             |
| `protected_times`      | `rule jsonb`, `strength` check                                                                                                                                                                                                                                             | `(owner_id)`                                     |
| `planning_preferences` | `owner_id` as pk (one per user)                                                                                                                                                                                                                                            | pk                                               |
| `calendar_connections` | `provider` check, `status` check, `sync_cursor` (column privileges: not selectable by `authenticated`)                                                                                                                                                                     | `(owner_id, provider)`                           |
| `oauth_tokens`         | **No policies for `authenticated`.** Only the server's elevated role can access it. Encrypted refresh token (app-level envelope encryption or Supabase Vault), `connection_id` fk on delete cascade                                                                        | `(connection_id)` unique                         |

Decisions deferred to later migrations: soft-delete versus hard-delete per
table (default is hard delete; see [SECURITY.md](./SECURITY.md) on retention).
