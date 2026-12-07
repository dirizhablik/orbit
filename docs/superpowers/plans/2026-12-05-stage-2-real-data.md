# Stage 2: Your Real Data Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The student connects Google Calendar and Canvas in Settings → Connections. Orbit then
keeps their events and due dates in sync, and shows them as a plain read-only agenda on Today and
Week.

**Architecture:**
- A new `integrations` slice:
  - **Domain:** pure mappers, area resolution and the agenda builder.
  - **Application:** ports and use cases (connect, sync, disconnect).
  - **Infrastructure:**
    - Supabase repositories;
    - an AES-256-GCM secret box;
    - a Google client written with `fetch` + Zod;
    - an SSRF-guarded Canvas feed client.
- **Server-side Google OAuth** uses the authorization code with PKCE, separate from sign-in.
- **When sync runs:**
  - on app open, if stale, through a server action;
  - from a Sync now button;
  - from a cron-secret route for the daily job.

**Tech Stack:** Next.js 16.4 App Router, Supabase (Postgres, RLS, `@supabase/ssr`), Zod 4, Node
`crypto` (AES-256-GCM), `ical.js` (or another maintained iCal parser, ≥ 7 days old), Vitest 4,
Playwright.

**Spec:** `docs/superpowers/specs/2026-12-05-stage-2-real-data-design.md` (approved). Its parent is
`docs/superpowers/specs/2026-12-04-orbit-v1-design.md` (§6.2, §6.3, §7.1–7.3, §7.8).

## Global Constraints

**Layers and composition**
- Layers and composition roots follow `.claude/rules/architecture.md`.
- Pages and components never import infrastructure. They wire through `src/app/**/data.ts`,
  `actions.ts`, `*-action.ts` or `route.ts`, all `server-only`.

**Database**
- Every new user table has `owner_id uuid not null references auth.users(id) on delete cascade`.
- RLS is enabled, with policies `to authenticated` using `(select auth.uid()) = owner_id` and
  `with check` on insert/update.
- Grants follow the Stage 1 migration's least-privilege block: revoke all from `anon`, and revoke
  truncate/references/trigger from `authenticated`.
- `connection_secrets` has RLS on, no policies, and all privileges revoked from `anon` and
  `authenticated`.

**Admin client**
- The admin client (`createAdminSupabase`) may be imported only by:
  - `src/infrastructure/db/account-deleter.ts`;
  - `src/infrastructure/db/connection-secrets-repository.ts`;
  - `src/app/api/cron/sync/route.ts`.
- Every query run through it filters by `owner_id` explicitly.

**Privacy**
- No event or task titles, notes, locations, attendee data, emails, tokens or feed URLs in logs,
  error messages or Sentry. Only ids and error codes.
- Secrets live in env and never under `NEXT_PUBLIC_`.

**Time**
- Domain code never reads the clock; callers pass `now: Instant`.
- Timed items are stored as UTC instants plus the source zone. All-day items are local dates with
  an exclusive end. Display uses the profile's `timeZone`.

**Google**
- Scopes are exactly `GOOGLE_CALENDAR_V1_SCOPES` from
  `src/modules/integrations/domain/calendar-connection.ts`. No write scope.
- The sync window is 8 weeks back and 26 weeks ahead, with `singleEvents=true`.

**Copy** (verbatim from spec §5.5)
- Google can: "See events on the calendars you pick."
- Google can't: "See calendars you didn't pick", "Change or delete your events", "Read your email".
- Canvas can: "See assignments, due dates and course events from your calendar feed."
- Canvas can't: "Submit or change your work", "See grades or messages", "Post anything for you".
- Canvas help: "In Canvas, open Calendar, then Calendar Feed, and copy the link."
- Picker hint: "If you added your Canvas calendar inside Google, leave it unchecked here and
  connect Canvas below, so items don't show twice."
- Empty agenda: "Connect your calendar in Settings to see your day here."
- Disconnect dialog: "Orbit stops syncing, deletes its access, and removes the events it brought
  in."

**Dependencies**
- The pnpm `minimumReleaseAge: 10080` policy applies to every new dependency.
- New env vars (server-only, required in staging and production): `GOOGLE_OAUTH_CLIENT_ID`,
  `GOOGLE_OAUTH_CLIENT_SECRET`, `TOKEN_ENCRYPTION_KEY` (base64 of 32 bytes), `CRON_SECRET`.

## Review Focus

1. **Google sync token expires (HTTP 410).** That calendar is re-pulled over the window with no
   duplicate rows, and the other calendars are untouched. Test in Task 4 (use case with fakes) and
   Task 5 (upsert idempotence).
2. **Two syncs at once.** Sync on open in two tabs, or alongside the cron job: only one runs per
   connection (lease), and the rows end identical. Test in Task 4 (lease) and Task 5 (concurrent
   upserts with `Promise.all`).
3. **The student removes Orbit's access at Google** (myaccount.google.com). The next sync gets
   `invalid_grant`. The connection becomes `needs_reauth`, Settings says "Reconnect Google Calendar",
   and Canvas still syncs. Test in Task 4 and Task 9.
4. **A Canvas URL aimed inside the network.** Examples: `https://169.254.169.254/...`, a hostname
   resolving to `10.0.0.5` or `::1`, a redirect to another host. Each is rejected with
   `canvas_blocked_address` before any request reaches it. Test in Task 7.
5. **Zones and DST in the agenda.** Three cases:
   - A 9:00 event authored in `America/Chicago`, in the week DST ends, shows at 10:00 for a viewer
     in `America/New_York`.
   - A multi-day all-day event appears on each day it spans, honouring the exclusive end.
   - An assignment due 23:59 local stays on its own day.

   Test in Task 3 (agenda builder).

---

### Task 1: Database: connections, sources, synced events and tasks

**Files:**
- Create: `supabase/migrations/20261205000000_connections_and_synced_items.sql`
- Modify: `src/infrastructure/db/database.types.ts` (regenerate with `pnpm db:types`)
- Test: `tests/integration/connections-rls.test.ts`

**Interfaces:**
- Produces these tables (snake_case columns):
  - **`connections`:**
    - `id`, `owner_id`;
    - `provider` text check in (`google`, `canvas`);
    - `status` text check in (`active`, `needs_reauth`, `error`), default `active`;
    - `account_label` text null, `last_synced_at`, `last_error_code` text null,
      `sync_started_at` timestamptz null;
    - `created_at`, `updated_at`;
    - unique `(owner_id, provider)`.
  - **`connection_secrets`:** `connection_id` primary key references `connections` on delete
    cascade, `owner_id`, `ciphertext` bytea, `iv` bytea, `auth_tag` bytea, `key_version` smallint,
    `updated_at`.
  - **`calendar_sources`:**
    - `id`, `owner_id`;
    - `connection_id` references `connections` on delete cascade;
    - `external_id`, `name`, `color` null, `included` boolean default false;
    - `default_life_area_id` references `life_areas` on delete set null;
    - `sync_token` null, `etag` null (Canvas feed ETag), `last_synced_at` null;
    - unique `(connection_id, external_id)`.
  - **`events`:**
    - `id`, `owner_id`;
    - `source` check in (`orbit`, `google`, `canvas`);
    - `calendar_source_id` references `calendar_sources` on delete cascade, null for `orbit`;
    - `external_id`, `ical_uid`, `etag` (all null for `orbit`);
    - timing: either `start_at`, `end_at`, `time_zone`, or `start_date`, `end_date`. A check
      constraint requires exactly one shape, plus `end > start`;
    - `title` (1–500 chars), `notes`, `location`, `busy` boolean default true, `cancelled`
      boolean default false, `life_area_id` null;
    - `created_at`, `updated_at`;
    - unique `(owner_id, calendar_source_id, external_id)`;
    - index `(owner_id, start_at)`, `(owner_id, start_date)`.
  - **`tasks`:**
    - `id`, `owner_id`, `title`;
    - due: either `due_at`, or `due_date` + `due_time_zone`. Both may be null; at most one shape;
    - `status` check in (`todo`, `in_progress`, `blocked`, `done`, `cancelled`), default `todo`;
    - `completed_at` null, `source` check in (`orbit`, `canvas`);
    - `calendar_source_id` (cascade, null for `orbit`), `external_id`, `life_area_id` null;
    - `created_at`, `updated_at`;
    - unique `(owner_id, calendar_source_id, external_id)`.
  - All tables use the `set_updated_at` trigger from Stage 1.

- [ ] **Step 1: Write integration tests** in `connections-rls.test.ts`, reusing
  `tests/integration/helpers.ts` (two users A and B):
  - `owners read and write only their own connections, sources, events and tasks`: B's selects
    return `[]` for A's rows, and B's insert with `owner_id = A` fails.
  - `moving a synced row to another owner is rejected` (`update events set owner_id = B` by A
    fails `with check`).
  - `connection_secrets is closed to signed-in users`: A cannot select, insert, update or delete
    their own secret row (error or `[]`). The admin client can.
  - `an event row has exactly one timing shape`: inserting both `start_at` and `start_date` fails
    with check violation `23514`.
  - `deleting a connection removes its sources, events and tasks`.
  - `deleting the user removes connections, secrets, sources, events and tasks`.
  - `a signed-in user can't change created_at on their profile or areas` (Stage 1 carry-over).
  - Run the existing `tests/integration/repositories.test.ts` too: it catches a column grant that's
    too narrow.
- [ ] **Step 2: Run** `pnpm test:integration`. Expected: FAIL (tables missing).
- [ ] **Step 3: Write the migration** with the columns above, RLS policies per Global Constraints,
  the revoke block, and the triggers. Also clear the Stage 1 carry-over. A column revoke doesn't
  narrow a table grant, so `revoke update on public.profiles, public.life_areas from authenticated`,
  then `grant update (...)` on only the columns the Stage 1 repositories write, never
  `id`, `owner_id` or `created_at`. Then run `pnpm db:reset && pnpm db:types`.
- [ ] **Step 4: Run** `pnpm test:integration && pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(db): connections, calendar sources, synced events and tasks with RLS`.

### Task 2: Env contract and the secret box

**Files:**
- Modify: `src/infrastructure/config/env-schema.ts`, `.env.example`
- Create: `src/infrastructure/crypto/secret-box.ts`
- Test: `tests/unit/infrastructure/env.test.ts` (extend), `tests/unit/infrastructure/secret-box.test.ts`

**Interfaces:**
- Produces: `ServerEnv` gains `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`,
  `TOKEN_ENCRYPTION_KEY` and `CRON_SECRET`.
  - All are optional in development and test, and required in staging and production through the
    existing `superRefine`.
  - `TOKEN_ENCRYPTION_KEY` must decode from base64 to exactly 32 bytes.
- Produces: `src/infrastructure/crypto/secret-box.ts`:
  - `export interface Sealed { ciphertext: Buffer; iv: Buffer; authTag: Buffer; keyVersion: number }`
  - `export function createSecretBox(keyBase64: string, keyVersion = 1): { seal(plaintext: string): Sealed; open(sealed: Sealed): string }`
  - Uses `aes-256-gcm` with a random 12-byte IV per seal. `open` throws
    `DomainError("storage_failed", "Secret could not be opened")` on a wrong key version or a
    failed auth tag.
  - The module is `server-only`.

- [ ] **Step 1: Write tests.**
  - env: `production without GOOGLE_OAUTH_CLIENT_ID fails and names it` (same for
    `TOKEN_ENCRYPTION_KEY` and `CRON_SECRET`); `a 16-byte TOKEN_ENCRYPTION_KEY is rejected`;
    `development without them passes`.
  - secret box:
    - `seal then open returns the plaintext`;
    - `two seals of the same text differ`;
    - `a flipped ciphertext byte fails to open`;
    - `a different key fails to open`;
    - `a different keyVersion fails to open`.
- [ ] **Step 2: Run** `pnpm test tests/unit/infrastructure`. Expected: FAIL.
- [ ] **Step 3: Implement** both files, and add the four names to `.env.example` with empty values
  and a one-line comment each. The comment for the key says
  "generate with `node -e \"console.log(crypto.randomBytes(32).toString('base64'))\"`".
- [ ] **Step 4: Run** `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(infra): env for Google OAuth, encryption key and cron secret; AES-GCM secret box`.

### Task 3: Domain: mapping, areas and the agenda

**Files:**
- Modify: `src/modules/integrations/domain/calendar-connection.ts`. Replace the Stage 0 sketch
  (`CalendarConnectionSchema`, `CalendarConnectionViewSchema`, `selectedCalendarIds`, `syncCursor`)
  with the types below, and keep `GOOGLE_CALENDAR_V1_SCOPES` and its existing test in
  `tests/unit/domain/schemas.test.ts`. Delete or adjust the other assertions in that test that
  cover the removed schemas.
- Create: `src/modules/integrations/domain/synced-items.ts`, `google-mapping.ts`,
  `canvas-mapping.ts`, `areas.ts`, `canvas-url.ts`. Export them from `index.ts`.
- Create: `src/modules/events/domain/agenda.ts`. Export it from the events `index.ts`.
- Modify: `src/modules/shared/domain/ids.ts`: add `CalendarSourceIdSchema` (branded uuid). Reuse
  the existing `CalendarConnectionId` for connections; don't add a second connection id.
- Test: `tests/unit/domain/google-mapping.test.ts`, `canvas-mapping.test.ts`, `areas.test.ts`,
  `canvas-url.test.ts`, `agenda.test.ts`, plus fixtures in `tests/fixtures/google/*.json` and
  `tests/fixtures/canvas/feed.ics`. Fixtures are real-shaped but invented, with no personal data.

**Interfaces:**
- Produces in `calendar-connection.ts`:
  - `ProviderSchema = z.enum(["google","canvas"])` and `ConnectionStatusSchema = z.enum(["active","needs_reauth","error"])`.
  - `Connection { id: CalendarConnectionId; ownerId: UserId; provider; status; accountLabel: string | null; lastSyncedAt: Instant | null; lastErrorCode: string | null; syncStartedAt: Instant | null }`.
  - `CalendarSource { id: CalendarSourceId; ownerId: UserId; connectionId: CalendarConnectionId; externalId: string; name: string; color: string | null; included: boolean; defaultLifeAreaId: LifeAreaId | null; syncToken: string | null; etag: string | null; lastSyncedAt: Instant | null }`.
  - `isStale(lastSyncedAt: Instant | null, now: Instant, minutes = 5): boolean`.
- Produces in `synced-items.ts`:
  - `SyncedEventDraft { externalId: string; icalUid: string | null; etag: string | null; timing: EventTiming; title: string; notes: string | null; location: string | null; busy: boolean; cancelled: boolean }`. `EventTiming` comes from the events domain.
  - `SyncedTaskDraft { externalId: string; title: string; due: TaskDeadline | null }`. `TaskDeadline` comes from the tasks domain.
  - `StoredEvent = SyncedEventDraft & { id: EventId; calendarSourceId: CalendarSourceId; source: "google" | "canvas" }`.
  - `StoredTask = SyncedTaskDraft & { id: TaskId; calendarSourceId: CalendarSourceId; status: TaskStatus }`.
- Produces in `google-mapping.ts`:
  - `mapGoogleEvent(raw: unknown, calendarZone: TimeZoneId): { kind: "upsert"; draft: SyncedEventDraft } | { kind: "cancel"; externalId: string } | { kind: "skip" }`.
  - Parses with a Zod schema of the Google Event fields used: `id`, `iCalUID`, `etag`, `status`,
    `summary`, `description`, `location`, `start`/`end` `{dateTime,timeZone}|{date}`,
    `transparency`, `eventType`, `attendees[].self`, `attendees[].responseStatus`.
  - Skips: `eventType` in `workingLocation`, `birthday`.
  - Sets `cancelled = true` when the attendee with `self` has `responseStatus === "declined"`.
  - Sets `busy = false` for `transparency === "transparent"`.
  - A missing `summary` becomes "Busy".
  - Timed events without `timeZone` use `calendarZone`.
  - `status === "cancelled"` returns `{ kind: "cancel", externalId }`. Incremental responses send
    cancelled stubs with only `id` and `status`, so the stored row keeps its timing and is only
    marked cancelled.
- Produces in `canvas-mapping.ts`:
  - `CanvasIcalItem { uid: string; summary: string; description: string | null; url: string | null; start: { date: LocalDate } | { at: Instant; timeZone: TimeZoneId }; end: { date: LocalDate } | { at: Instant; timeZone: TimeZoneId } | null }`.
    This is a plain object the infrastructure parser produces.
  - `canvasItemToDraft(item: CanvasIcalItem, viewerZone: TimeZoneId): { kind: "task"; draft: SyncedTaskDraft } | { kind: "event"; draft: SyncedEventDraft }`.
    - Items whose `uid` starts with `event-assignment-` become tasks. The due date is
      `{kind:"instant", at}` for date-time, or `{kind:"date", date, timeZone: viewerZone}` for
      date-only.
    - Everything else becomes events.
    - The `[CODE]` suffix in `summary` is kept.
- Produces in `areas.ts`:
  - `KEYWORD_KINDS: ReadonlyArray<readonly [RegExp, LifeAreaKind]>`, with the mapping from spec
    §5.4:
    - `/\b(gym|lift|run|workout)/i` → `fitness`;
    - `/\b(lecture|exam|quiz|midterm|final|class|homework|hw|lab|seminar)\b/i` → `academics`;
    - `/\b(club|practice|rehears|dance|taekwondo|tkd|team)/i` → `clubs`;
    - `/\b(interview|career fair|recruit|application)/i` → `career`;
    - `/\b(dinner|lunch|party|hang ?out|birthday)/i` → `relationships`.
  - `resolveAreaId(title: string, source: Pick<CalendarSource, "defaultLifeAreaId">, areas: readonly LifeArea[]): LifeAreaId | null`.
    Order: the source default if it is among `areas`, then the first keyword match mapped to the
    user's first area of that kind by `sortOrder`, then null.
  - `suggestDefaultAreaId(calendarName: string, provider: Provider, areas): LifeAreaId | null`.
    Canvas gets the first `academics` area. Google calendars use the keywords on the calendar name,
    or null.
- Produces in `canvas-url.ts`: `parseCanvasFeedUrl(input: unknown): URL`.
  - It throws `DomainError("validation_failed", "canvas_not_a_feed")` unless all of these hold:
    `https:`, port empty or 443, a hostname that is not an IPv4/IPv6 literal, and a path matching
    `/^\/feeds\/calendars\/[A-Za-z0-9_\-]+\.ics$/`.
  - It is pure, with no DNS. Network checks are in Task 7.
- Produces in `agenda.ts`:
  - `AgendaItem { key: string; kind: "event" | "due"; title: string; allDay: boolean; start: Instant | null; end: Instant | null; lifeAreaId: LifeAreaId | null; source: "google" | "canvas" }`.
  - `AgendaDay { date: LocalDate; items: AgendaItem[] }`.
  - `buildAgenda(input: { events: readonly StoredEvent[]; tasks: readonly StoredTask[]; sources: readonly CalendarSource[]; areas: readonly LifeArea[]; from: LocalDate; to: LocalDate; zone: TimeZoneId }): AgendaDay[]`.
  - It returns one entry per date in `[from, to)`, empty days included.
  - It drops cancelled events and tasks with status `done` or `cancelled`.
  - It keeps one event per non-null `icalUid`: the first by included source order.
  - Within a day: all-day items first, then timed items by start, then date-only due items last.
  - `lifeAreaId` comes from `resolveAreaId`.
  - Timed events spanning midnight appear on each local day they touch.
  - It uses the existing `eventInstantRange` and zoned-time helpers in `shared/domain`; there is no
    new date library.

- [ ] **Step 1: Write fixture tests.**
  - `google-mapping.test.ts`:
    - `maps a timed event with its own zone`;
    - `maps an all-day multi-day event with exclusive end`;
    - `marks a declined invite cancelled`;
    - `skips working-location and birthday events`;
    - `maps a transparent event as not busy`;
    - `maps an incremental cancelled stub to cancel`;
    - `titles a summary-less event Busy`;
    - `uses the calendar zone when the event has none`.
  - `canvas-mapping.test.ts`:
    - `assignment with a due time becomes an instant task`;
    - `date-only assignment becomes a date task in the viewer zone`;
    - `course event becomes an event and keeps its [CODE] suffix`.
  - `areas.test.ts`:
    - `source default wins`;
    - `default pointing at an archived or missing area falls through`;
    - `keyword maps to the first area of that kind`;
    - `no match gives null`;
    - `Canvas suggests the first academics area`.
  - `canvas-url.test.ts`:
    - accepts `https://canvas.school.edu/feeds/calendars/user_abc123.ics`;
    - rejects `http://…`, `https://10.0.0.5/feeds/calendars/user_a.ics`,
      `https://[::1]/feeds/calendars/user_a.ics`, `https://canvas.school.edu:8443/feeds/…`,
      `https://canvas.school.edu/courses/1`, and non-strings.
  - `agenda.test.ts`: the three Review Focus 5 cases, plus:
    - `the same iCalUID on two calendars shows once`;
    - `cancelled and done items are hidden`;
    - `days with nothing are present and empty`;
    - `all-day before timed before date-only due`.
- [ ] **Step 2: Run** `pnpm test tests/unit/domain`. Expected: FAIL (modules missing).
- [ ] **Step 3: Implement** the files with the signatures above. The domain imports only `zod` and
  other domains.
- [ ] **Step 4: Run** `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(integrations): domain mapping for Google and Canvas, area rules, agenda builder`.

### Task 4: Application: ports and sync use cases

**Files:**
- Create: `src/modules/integrations/application/ports.ts`, `connect.ts`, `sync.ts`, `disconnect.ts`,
  `views.ts`
- Modify: `src/modules/profile/application/account-use-cases.ts` (`deleteAccount` revokes Google
  first)
- Test: `tests/unit/application/integrations-fakes.ts`, `tests/unit/application/sync.test.ts`,
  `connect.test.ts`, `disconnect.test.ts`, `account.test.ts` (extend)

**Interfaces:**
- Produces ports in `ports.ts`:
  - `ConnectionRepository` (`connectionId` is `CalendarConnectionId` throughout):
    ```
    list(ownerId): Promise<Connection[]>
    get(ownerId, provider): Promise<Connection | null>
    upsert(ownerId, provider, accountLabel: string | null, now): Promise<Connection>
    tryStartSync(ownerId, connectionId, now, leaseSeconds: number): Promise<boolean>
    finishSync(ownerId, connectionId, outcome: { ok: true; at: Instant } | { ok: false; code: string; status: ConnectionStatus }): Promise<void>
    delete(ownerId, connectionId): Promise<void>
    ```
  - `SecretStore`:
    ```
    put(ownerId, connectionId, plaintext: string): Promise<void>
    get(ownerId, connectionId): Promise<string | null>
    ```
  - `CalendarSourceRepository`:
    ```
    list(ownerId, connectionId?): Promise<CalendarSource[]>
    upsertMany(ownerId, connectionId, sources: { externalId; name; color; included; defaultLifeAreaId }[]): Promise<void>
    update(ownerId, sourceId, patch: Partial<Pick<CalendarSource, "included" | "defaultLifeAreaId" | "syncToken" | "etag" | "lastSyncedAt">>): Promise<void>
    ```
  - `SyncedItemRepository`:
    ```
    upsertEvents(ownerId, source: CalendarSource, drafts: SyncedEventDraft[], now): Promise<number>
    cancelEvents(ownerId, sourceId, externalIds: string[], now): Promise<number>
    upsertTasks(ownerId, source, drafts: SyncedTaskDraft[], now): Promise<number>
    deleteUpcomingMissing(ownerId, sourceId, keepExternalIds: string[], now): Promise<number>
    deleteBySource(ownerId, sourceId): Promise<void>
    listRange(ownerId, range: InstantRange): Promise<{ events: StoredEvent[]; tasks: StoredTask[] }>
    ```
    Upserts write only source-owned columns. Task `status` is never written by a sync.
  - `GoogleCalendarClient`:
    ```
    exchangeCode(code, verifier, redirectUri): Promise<{ refreshToken: string; email: string | null }>
    accessToken(refreshToken): Promise<string>
    listCalendars(accessToken): Promise<{ externalId; name; color: string | null; primary: boolean; timeZone: TimeZoneId }[]>
    listEvents(accessToken, calendarId, query: { syncToken: string } | { timeMin: Instant; timeMax: Instant }): Promise<{ items: unknown[]; nextSyncToken: string }>
    revoke(refreshToken): Promise<void>
    ```
    It throws `IntegrationError` with codes `google_reauth`, `google_sync_token_expired`,
    `google_rate_limited` or `google_unavailable`.
  - `CanvasFeedClient`:
    ```
    fetch(url: URL, etag: string | null): Promise<{ status: "not_modified" } | { status: "ok"; etag: string | null; items: CanvasIcalItem[] }>
    ```
    It throws `IntegrationError` codes `canvas_unreachable`, `canvas_not_a_feed` or
    `canvas_blocked_address`.
  - `export class IntegrationError extends Error { constructor(readonly code: string) }`.
  - `IntegrationDeps = { connections; secrets; sources; items; google; canvas; areas: LifeAreaRepository; profiles: ProfileRepository }`.
- Produces use cases. `actor`-taking ones call `requireActor`. `ownerId`-taking ones are only for
  trusted callers (other use cases, cron).
  - `completeGoogleConnect(actor, input: { code: string; verifier: string; redirectUri: string }, deps, now): Promise<Connection>`:
    1. exchange the code;
    2. upsert the connection with `accountLabel = email`;
    3. `secrets.put`;
    4. `listCalendars` into `upsertMany`. The primary calendar is included and the others aren't.
       Defaults come from `suggestDefaultAreaId`, and existing sources keep their choices.
  - `connectCanvas(actor, url: unknown, deps, now): Promise<Connection>`:
    1. `parseCanvasFeedUrl`;
    2. `canvas.fetch` once (errors propagate as codes);
    3. upsert the connection;
    4. `secrets.put(url.href)`;
    5. one source (`externalId: "feed"`, name "Canvas", included, default from
       `suggestDefaultAreaId`);
    6. then `syncConnection`.
  - `syncConnection(ownerId, connectionId, deps, now): Promise<{ changed: boolean }>`:
    - **Lease:** `tryStartSync` with a 120 s lease. A false lease returns `{changed:false}`.
    - **Google:** for each included source, list events with `{syncToken}`, or with the window
      `now − 56 days` to `now + 182 days` when it has none.
      - On `google_sync_token_expired`, clear the token and retry that source with the window once.
      - `upsert` drafts go to `upsertEvents` and `cancel` results go to `cancelEvents`.
      - Save `nextSyncToken`.
      - A per-source failure records the code but continues with the other sources.
      - `google_reauth` stops the run and sets status `needs_reauth`.
    - **Canvas:** fetch with the source `etag`. `not_modified` changes nothing. `ok` upserts tasks
      and events and calls `deleteUpcomingMissing` with all external ids. Save the `etag`.
    - **Finish:** `finishSync` with ok or `{code, status: "error"}`.
  - `syncIfStale(actor, deps, now): Promise<{ changed: boolean }>` syncs each connection where
    `isStale(lastSyncedAt, now)` and `status !== "needs_reauth"`.
  - `syncNow(actor, deps, now)` does the same without the staleness check.
  - `setCalendarSources(actor, choices: unknown, deps, now): Promise<void>`:
    1. Zod-parse `{ sourceId: CalendarSourceId; included: boolean; defaultLifeAreaId: LifeAreaId | null }[]`.
       Each source must belong to the actor, else `not_found`.
    2. Newly unticked sources get `deleteBySource` and `syncToken = null`.
    3. Then `syncConnection` for Google.
  - `disconnect(actor, provider: unknown, deps, log: (code: string) => void): Promise<void>`:
    for Google, `secrets.get` then `google.revoke`. A failure calls `log(code)` and continues.
    Then `connections.delete`, which cascades the secret, sources and items.
  - `revokeAllConnections(ownerId, deps, log): Promise<void>` revokes Google when connected.
    `deleteAccount` gains `connections` deps and calls it before `deleter.deleteUser`.
  - `getConnectionsView(actor, deps): Promise<{ provider; status; accountLabel; lastSyncedAt; lastErrorCode; sources: { id; name; color; included; defaultLifeAreaId }[] }[]>`.
    It returns no sync tokens, etags or secrets.
  - `getAgenda(actor, range: { from: LocalDate; to: LocalDate }, deps): Promise<{ connected: boolean; days: AgendaDay[] }>`.
    It loads the profile zone, areas, sources and `listRange`, then calls `buildAgenda`.

- [ ] **Step 1: Write fakes** in `integrations-fakes.ts`. They are in-memory implementations of
  every port. Fake Google and Canvas clients replay scripted responses and errors.
- [ ] **Step 2: Write tests.**
  - `sync.test.ts`:
    - `first Google sync pulls the window and stores the sync token`;
    - `next sync uses the token`;
    - `a 410 clears the token and re-pulls without duplicates`;
    - `invalid_grant sets needs_reauth and stops`;
    - `one failing calendar does not stop the others`;
    - `a held lease skips the run`;
    - `Canvas not_modified changes nothing`;
    - `Canvas deletes only upcoming items missing from the feed`;
    - `a re-sync keeps a task's done status`;
    - `syncIfStale skips fresh and needs_reauth connections`.
  - `connect.test.ts`:
    - `Google connect stores the refresh token and includes only the primary calendar`;
    - `reconnect keeps existing calendar choices`;
    - `Canvas connect rejects a non-feed URL before any fetch`;
    - `Canvas connect maps fetch errors to their code`;
    - `setCalendarSources rejects another user's source`;
    - `unticking a calendar deletes its events`.
  - `disconnect.test.ts`:
    - `revokes at Google then deletes`;
    - `a revoke failure is logged by code and still deletes`.
  - `account.test.ts`: `deleting the account revokes Google first`.
- [ ] **Step 3: Run** `pnpm test tests/unit/application`. Expected: FAIL.
- [ ] **Step 4: Implement** the ports and use cases.
- [ ] **Step 5: Run** `pnpm check`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(integrations): connect, sync and disconnect use cases`.

### Task 5: Supabase repositories

**Files:**
- Create: `src/infrastructure/db/connection-repository.ts`, `calendar-source-repository.ts`,
  `synced-item-repository.ts`, `connection-secrets-repository.ts`. Mappers go in the existing
  `mappers.ts`.
- Test: `tests/integration/integrations-repositories.test.ts`

**Interfaces:**
- Consumes: the Task 4 ports, the Task 2 `createSecretBox`, and `createAdminSupabase`.
- Produces:
  - `SupabaseConnectionRepository(db)`, `SupabaseCalendarSourceRepository(db)` and
    `SupabaseSyncedItemRepository(db)`. They take any `SupabaseClient<Database>` and every query
    filters `owner_id`.
  - `SupabaseSecretStore(box: ReturnType<typeof createSecretBox>)` uses the admin client
    internally.
  - `tryStartSync` is one conditional update:
    `update connections set sync_started_at = now where id = ? and owner_id = ? and (sync_started_at is null or sync_started_at < now - lease)`,
    returning rows. The result is true when a row came back.
  - Upserts use `onConflict: "owner_id,calendar_source_id,external_id"` with only source-owned
    columns in the payload.
  - `listRange` returns timed rows overlapping the range, and all-day or date-due rows whose dates
    fall within the range widened by one day each side. The widening covers every viewer zone, and
    `buildAgenda` trims the extra rows.
  - `deleteUpcomingMissing` deletes events with `coalesce(start_at, start_date) >= now` and tasks
    with `coalesce(due_at, due_date) >= now`, when their `external_id` is not in the keep list.

- [ ] **Step 1: Write integration tests:**
  - `upserting the same drafts twice keeps one row each`;
  - `two concurrent upserts of the same drafts end with one row each` (`Promise.all`);
  - `the same external id on two calendars stores two rows`;
  - `a sync upsert never changes a task's status`;
  - `deleteUpcomingMissing keeps past items`;
  - `tryStartSync grants one of two concurrent callers`;
  - `the secret store round-trips and the row holds no plaintext`;
  - `listRange returns timed and all-day items overlapping the range`.
- [ ] **Step 2: Run** `pnpm test:integration`. Expected: FAIL.
- [ ] **Step 3: Implement.** Errors throw `DomainError("storage_failed", "<table> <op> failed: <code>")`.
- [ ] **Step 4: Run** `pnpm test:integration && pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(infra): Supabase repositories for connections, sources, synced items and secrets`.

### Task 6: Google client and OAuth routes

**Files:**
- Create: `src/infrastructure/google/google-calendar-client.ts`,
  `src/app/api/connections/google/start/route.ts`,
  `src/app/api/connections/google/callback/route.ts`,
  `src/infrastructure/google/pkce.ts`
- Modify: `src/app/(app)/data.ts` (an `integrationDeps()` factory)
- Test: `tests/unit/infrastructure/google-client.test.ts`, `tests/unit/infrastructure/pkce.test.ts`,
  `tests/unit/app/google-oauth-routes.test.ts`

**Interfaces:**
- Consumes: the `GoogleCalendarClient` port, `completeGoogleConnect`, `getActor` and `serverEnv`.
- Produces: `FetchGoogleCalendarClient(clientId, clientSecret, fetchImpl = fetch)`. It uses:
  - token endpoint `https://oauth2.googleapis.com/token`;
  - revoke `https://oauth2.googleapis.com/revoke`;
  - calendar list `https://www.googleapis.com/calendar/v3/users/me/calendarList`;
  - events `…/calendars/{id}/events` with `singleEvents=true`, `maxResults=2500` and paging.
  - The email comes from the token response's `id_token` claims if present, otherwise null. The
    `openid email` scopes are not requested, so expect null.
  - A token response without `refresh_token` throws `google_denied`: Orbit can't sync without
    one.
  - Status mapping: 400 `invalid_grant` → `google_reauth`; 410 → `google_sync_token_expired`;
    429/403 rate limit → `google_rate_limited`; 5xx or network → `google_unavailable`.
- Produces: `pkce.ts` with `createPkcePair(): { verifier: string; challenge: string }` (S256) and
  `randomState(): string`.
- Produces: `GET /api/connections/google/start`.
  - With no actor, redirect to `/sign-in`.
  - Otherwise set cookie `orbit_google_oauth` (`{state, verifier}` as JSON, httpOnly, secure
    outside development, SameSite=Lax, path `/api/connections/google`, max-age 600).
  - Then redirect 307 to `https://accounts.google.com/o/oauth2/v2/auth` with `client_id`,
    `redirect_uri=${SITE_URL ?? origin}/api/connections/google/callback`, `response_type=code`,
    `scope` = the two scopes joined by spaces, `access_type=offline`, `prompt=consent`,
    `include_granted_scopes=true`, `state`, `code_challenge` and `code_challenge_method=S256`.
- Produces: `GET /api/connections/google/callback`.
  1. Read and clear the cookie.
  2. Redirect to `/settings/connections?error=google_state` when `state` is missing or doesn't
     match.
  3. Redirect with `?error=google_denied` when the query has `error`.
  4. With no actor, redirect to `/sign-in`.
  5. Otherwise call `completeGoogleConnect`, then redirect to `/settings/connections?picked=google`.
     An `IntegrationError` code becomes `?error=<code>`.

- [ ] **Step 1: Write tests.** These use a stubbed `fetchImpl` and mocked `next/headers`, `getActor`
  and deps.
  - client:
    - `exchanges a code with the verifier and client secret`;
    - `a token response without a refresh token throws google_denied`;
    - `pages through events and returns nextSyncToken`;
    - `maps invalid_grant, 410, 429 and 503 to their codes`;
    - `revoke posts the token`.
  - pkce: `challenge is base64url SHA-256 of the verifier`.
  - routes:
    - `start without a session goes to sign-in`;
    - `start sets the cookie and redirects with S256 challenge and both read-only scopes`;
    - `callback with a mismatched state redirects with google_state and connects nothing`;
    - `callback with error=access_denied redirects with google_denied`;
    - `callback success redirects to picked=google`.
- [ ] **Step 2: Run** `pnpm test tests/unit/infrastructure tests/unit/app`. Expected: FAIL.
- [ ] **Step 3: Implement.** The client never logs URLs with tokens, or response bodies.
- [ ] **Step 4: Run** `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(google): OAuth with PKCE and a read-only Calendar client`.

### Task 7: Canvas feed client (SSRF-guarded)

**Files:**
- Create: `src/infrastructure/canvas/canvas-feed-client.ts`, `src/infrastructure/canvas/ical.ts`,
  `src/infrastructure/net/public-address.ts`
- Modify: `package.json` / `pnpm-lock.yaml` (iCal parser)
- Test: `tests/unit/infrastructure/public-address.test.ts`, `canvas-feed-client.test.ts`

**Interfaces:**
- Consumes: the `CanvasFeedClient` port and `CanvasIcalItem`.
- Produces:
  - `isPublicAddress(ip: string): boolean`. It returns false for:
    - IPv4 `0/8`, `10/8`, `100.64/10`, `127/8`, `169.254/16`, `172.16/12`, `192.168/16`, `198.18/15`,
      `224/4`, `240/4`;
    - IPv6 `::`, `::1`, `fc00::/7`, `fe80::/10`, `ff00::/8`, and IPv4-mapped forms of the above.
  - `parseCanvasIcs(text: string): CanvasIcalItem[]`. VEVENTs only, with `TZID` handled. It throws
    `IntegrationError("canvas_not_a_feed")` on unparsable text.
  - `GuardedCanvasFeedClient(opts: { lookup?: typeof dns.promises.lookup; fetchImpl?: typeof fetch; allowOrigin?: string | null })`:
    - Resolve all addresses for the hostname. Any non-public address throws
      `canvas_blocked_address`.
    - `fetch` with `redirect: "manual"`. A redirect is followed only to the same host, at most 3
      times, re-validated each time.
    - 10 s timeout through `AbortSignal.timeout`.
    - Stream the body with a 5 MB cap, then `canvas_unreachable`.
    - Send `If-None-Match` with the etag. A 304 returns `not_modified`.
    - A non-`text/calendar` body that doesn't parse throws `canvas_not_a_feed`.
    - `allowOrigin` (set only when `APP_ENV === "test"` from `CANVAS_FIXTURE_ORIGIN`) skips the
      address check for exactly that origin. This enables E2E.

- [ ] **Step 1: Write tests:**
  - `public-address.test.ts`: a table of the ranges above (false), plus `8.8.8.8` and
    `2606:4700::1111` (true).
  - `canvas-feed-client.test.ts`, with stubbed `lookup`/`fetchImpl`:
    - `blocks a hostname resolving to 10.0.0.5`;
    - `blocks when any of several addresses is private`;
    - `blocks a redirect to another host`;
    - `follows a same-host redirect`;
    - `returns not_modified on 304 with If-None-Match sent`;
    - `stops at 5 MB`;
    - `maps a timeout to canvas_unreachable`;
    - `parses the fixture feed into items`.
- [ ] **Step 2: Run** `pnpm test tests/unit/infrastructure`. Expected: FAIL.
- [ ] **Step 3: Add the parser** (`pnpm add ical.js`, or an equivalent ≥ 7 days old), then
  implement.
- [ ] **Step 4: Run** `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(canvas): SSRF-guarded Calendar Feed client and iCal parsing`.

### Task 8: Sync triggers: on open, Sync now, daily job; export

**Files:**
- Create: `src/app/(app)/sync-action.ts`, `src/components/layout/sync-on-open.tsx` (client),
  `src/app/api/cron/sync/route.ts`
- Modify: `src/app/(app)/layout.tsx` (render `<SyncOnOpen />`), `src/app/(app)/data.ts`,
  `src/modules/profile/application/account-use-cases.ts` (export includes integrations),
  `src/app/(app)/settings/actions.ts` (`confirmDeleteAccount` passes the new deps)
- Test: `tests/unit/app/cron-sync.test.ts`, `tests/component/sync-on-open.test.tsx`,
  `tests/unit/application/account.test.ts` (extend)

**Interfaces:**
- Consumes: `syncIfStale`, `syncConnection`, the Task 5 repositories over the admin client, and
  `ConnectionRepository.list`.
- Produces: the server action `syncIfStaleAction(): Promise<{ changed: boolean }>`, which uses
  `getActor` and the system clock.
- Produces: `SyncOnOpen`. On mount it calls `syncIfStaleAction()` once (ref guard, as `FirstRun`
  does). When `changed`, it calls `router.refresh()`. It swallows failures silently: errors are
  stored on the connection.
- Produces: `GET /api/cron/sync`.
  - 401 unless `Authorization: Bearer ${CRON_SECRET}`, compared with `crypto.timingSafeEqual`. A
    missing secret is 401.
  - Lists all connections with status `active` or `error` through the admin client, using
    `select owner_id, id`.
  - Runs `syncConnection(ownerId, id, deps, now)` sequentially.
  - Returns `{ synced: number, failed: number }`.
  - Export `dynamic = "force-dynamic"`. No schedule is added yet (Stage 7).
- Produces: `AccountExport` gains
  `connections: { provider; status; lastSyncedAt }[]`, `calendarSources`, `events` and `tasks`.
  It excludes secrets, sync tokens and etags.

- [ ] **Step 1: Write tests.**
  - cron:
    - `rejects a missing or wrong bearer with 401`;
    - `syncs every active connection and reports counts`;
    - `one failing connection does not stop the rest`.
  - sync-on-open:
    - `calls the action once and refreshes when changed`;
    - `does not refresh when unchanged`.
  - account: `export includes connections and synced items but no secrets or tokens`.
- [ ] **Step 2: Run** the tests. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(sync): sync on open, daily job endpoint, export of synced data`.

### Task 9: Settings → Connections

**Files:**
- Create: `src/components/settings/connections-panel.tsx` (client),
  `src/components/settings/calendar-picker.tsx` (client),
  `src/components/settings/canvas-form.tsx` (client),
  `src/app/(app)/settings/connections-actions.ts`,
  `src/components/settings/connection-errors.ts`
- Modify: `src/app/(app)/settings/[section]/page.tsx` (adds the `connections` section),
  `src/components/settings/settings-nav.tsx` (adds "Connections" between Account and Data and
  privacy)
- Test: `tests/component/connections-panel.test.tsx`, `tests/component/calendar-picker.test.tsx`,
  `tests/unit/connection-errors.test.ts`

**Interfaces:**
- Consumes: `getConnectionsView`, `connectCanvas`, `disconnect`, `syncNow`, `setCalendarSources`
  and `loadLifeAreas`.
- Produces server actions. Each calls `getActor` and returns
  `{ ok: true } | { ok: false; message: string }`:
  - `connectCanvasAction(formData)` (field `url`);
  - `disconnectAction(formData)` (field `provider`);
  - `syncNowAction()`;
  - `saveCalendarSourcesAction(formData)` (fields `sources` as JSON).
- Produces: `connectionErrorMessage(code: string): string`, with this exact copy:
  - `google_reauth`: "Google stopped Orbit's access. Reconnect Google Calendar."
  - `google_rate_limited`: "Google asked Orbit to slow down. It will try again soon."
  - `google_unavailable`: "Couldn't reach Google. Orbit will try again."
  - `google_state` / `google_denied`: "Google sign-in didn't finish. Try connecting again."
  - `canvas_not_a_feed`: "That isn't a Canvas Calendar Feed link. In Canvas, open Calendar, then
    Calendar Feed, and copy the link."
  - `canvas_unreachable`: "Couldn't reach Canvas. Check the link and try again."
  - `canvas_blocked_address`: "Orbit can't use that link."
  - Any other code: "Something went wrong syncing. Orbit will try again."
- Produces UI per spec §5.5 and the prototype's `.cn` rows:
  - The Google row: Connect, which links to `/api/connections/google/start`; Choose calendars;
    Sync now; Disconnect.
  - The status line is "Synced {relative} ago. {n} calendars.", or the error message.
  - The "Orbit can / can't" lists use the Global Constraints copy.
  - The picker shows a row per source (color dot, name, Include switch, area select), the hint
    copy, and Save. It opens automatically when `?picked=google`.
  - Canvas: Connect opens a URL field with the help copy, then Sync now and Disconnect.
  - Disconnect asks for confirmation with the dialog copy.
  - `?error=<code>` shows `connectionErrorMessage(code)` in a `role="alert"` region.

- [ ] **Step 1: Write tests.**
  - panel:
    - `not connected shows Connect for both with the can/can't lists`;
    - `needs_reauth shows the reconnect message`;
    - `disconnect asks for confirmation with the dialog copy`;
    - `error query shows the mapped message`.
  - picker:
    - `opens when picked=google`;
    - `toggling include and area submits the choices`;
    - `shows the Canvas hint`.
  - errors: each code maps to its copy, and an unknown code maps to the fallback.
- [ ] **Step 2: Run** the tests. Expected: FAIL.
- [ ] **Step 3: Implement**, restyled to the prototype with existing `src/components/ui/*`
  primitives. Icon-only buttons are labelled and focus is visible.
- [ ] **Step 4: Run** `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(settings): Connections for Google Calendar and Canvas`.

### Task 10: Agenda on Today and Week, E2E, docs

**Files:**
- Create: `src/components/agenda/agenda-list.tsx`, `src/components/agenda/agenda-day.tsx`
- Modify: `src/app/(app)/page.tsx`, `src/app/(app)/week/page.tsx`, `src/app/(app)/data.ts`
  (`loadAgenda(range)`), `playwright.config.ts` (a fixture server for the Canvas feed plus
  `CANVAS_FIXTURE_ORIGIN`), `README.md`, `docs/ARCHITECTURE.md`, `docs/DATA_MODEL.md`
- Create: `tests/e2e/fixtures/canvas-feed-server.mjs`, `tests/e2e/connections.spec.ts`
- Test: `tests/component/agenda-list.test.tsx`

**Interfaces:**
- Consumes: `getAgenda` and `connectionErrorMessage`.
- Produces:
  - **Today:** "today" in the profile's zone, `[today, today+1)`, rendered with `AgendaList`.
  - **Week:** the current week starting at `preferences.weekStartsOn`, 7 days, grouped by day with
    day headings ("Mon, Dec 7").
  - **Rows:** time, or "All day", or "Due" (for date-only tasks); then the title; an area color dot
    (grey when null); and a source label ("Google Calendar" or "Canvas"). Times follow
    `preferences.timeFormat`.
  - **Empty states:**
    - not connected: "Connect your calendar in Settings to see your day here." with a link to
      `/settings/connections`;
    - connected but empty day: "Nothing on today."
  - **Fixture server:** `canvas-feed-server.mjs` serves `tests/fixtures/canvas/feed.ics` at
    `/feeds/calendars/user_e2e.ics` on `127.0.0.1:4010`. It has dates relative to the current day,
    generated when served.

- [ ] **Step 1: Write tests.**
  - component:
    - `orders all-day, timed, then due`;
    - `shows a grey dot when no area`;
    - `uses 24h when the profile says so`;
    - `shows the not-connected empty state with a link`.
  - E2E `connections.spec.ts` (signed in through the existing helper):
    - `Connections lists Google and Canvas with what Orbit can and can't do`;
    - `a non-feed Canvas link shows the feed error`;
    - `connecting the Canvas fixture shows its items on Today and Week`;
    - `disconnecting Canvas removes its items`.
- [ ] **Step 2: Run** `pnpm test tests/component && pnpm test:e2e`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement the pages and the fixture server.**
- [ ] **Step 4: Update docs.**
  - README "Connect Google Calendar (local)":
    1. In the existing Google client, add the redirect URI
       `http://localhost:3000/api/connections/google/callback`.
    2. Under Data access, add the scopes `…/auth/calendar.calendarlist.readonly` and
       `…/auth/calendar.events.readonly`.
    3. Click Audience → Publish app.
    4. Put the client id and secret in `.env.local` as `GOOGLE_OAUTH_CLIENT_ID` /
       `GOOGLE_OAUTH_CLIENT_SECRET`.
    5. Generate `TOKEN_ENCRYPTION_KEY` and `CRON_SECRET`.
  - ARCHITECTURE: the integrations slice and the sync triggers.
  - DATA_MODEL: the new tables.
- [ ] **Step 5: Final verification.**
  Run: `pnpm check && pnpm test:integration && pnpm test:e2e && pnpm build` (with `APP_ENV=test`
  and local env as in `playwright.config.ts`).
  Expected: all pass.
- [ ] **Step 6: Commit** `feat(agenda): real events and due dates on Today and Week; E2E and docs`.

**Manual step for the developer (after Task 10):** the Google setup in the README, then Connect
Google Calendar with their own account. Claude generates the local `TOKEN_ENCRYPTION_KEY` and
`CRON_SECRET` into `.env.local` without printing them.
