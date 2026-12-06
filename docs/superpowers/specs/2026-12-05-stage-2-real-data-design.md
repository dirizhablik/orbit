# Stage 2: Your real data (design)

Status: approved by the developer · 2026-12-05.
Parent spec: `docs/superpowers/specs/2026-12-04-orbit-v1-design.md` (§6.2, §6.3, §7.1–7.3, §7.8, §8).
This document narrows that spec for Stage 2 and records the calls the parent spec left open.

## 1. Intent

The developer wants to open Orbit and see their real week: classes, practices, club events and
Canvas due dates, pulled in automatically and kept up to date. They also need to trust the data:
nothing duplicated, nothing missing, times correct. Stage 3 builds the real calendar views. Stage 2
makes the data real and shows it plainly, so it can be checked.

## 2. Goals, non-goals, anti-goals

**Goals**
- Connect Google Calendar from Settings → Connections with read-only access. Pick which calendars
  to include and give each a default life area. Orbit pre-fills the area from the calendar name.
- Connect Canvas by pasting its Calendar Feed URL. Assignments become tasks with due dates. Course
  events become events. Both default to School.
- Sync:
  - on app open, when the last sync is older than 5 minutes;
  - with a Sync now button;
  - with a daily job endpoint, ready for the Stage 7 deploy.

  Sync is incremental where the source allows it, idempotent and retry-safe.
- Interim agenda (the developer chose option A):
  - Today lists the day's events in time order, all-day items first, plus what's due today.
  - Week lists the current week grouped by day, starting on the profile's `weekStartsOn`.
  - Each row shows time, title, an area color dot and a source label.
  - The agenda is read-only. Stage 3 replaces it.
- Disconnect revokes Orbit's access (at Google for Google), stops syncing and handles the synced
  data per §5.6.
- Account deletion also revokes the Google token. Export includes connections (without secrets),
  calendar sources, events and tasks.

**Non-goals (later stages)**
- The calendar timeline and grid, day browsing, any week navigation, Month: Stage 3.
- Creating, editing or moving events, and tap-to-change area (`event_overlays` UI): Stage 3.
- The tasks UI, Not scheduled yet, Inbox: Stage 4. Canvas tasks are stored now and shown only as
  "Due" lines in the agenda.
- Write scopes, the "Orbit" calendar, Outlook, Canvas API tokens.
- Turning on the production cron schedule: Stage 7. The endpoint exists and is tested now.

**Anti-goals (would be a failure even if it works)**
- Writing to, or changing, anything in Google or Canvas.
- Tokens or the Canvas feed URL readable by the browser, by `authenticated` database roles, or in
  logs.
- Event titles, notes or attendees in logs, Sentry or error messages.
- Duplicate events after re-syncs, or events silently missing after a failed sync.
- A page load that waits for a sync.
- Server-side request forgery through the pasted Canvas URL.

## 3. Constraints

- Orbit rules: `.claude/rules/architecture.md`, `privacy-security.md`, `time.md`.
- Instants are stored in UTC with the source event's zone. All-day items are local dates with an
  exclusive end. Display uses the profile's zone.
- The Google OAuth app is published unverified, which allows up to 100 users for sensitive scopes.
  The developer sees Google's "unverified app" screen once.
- pnpm `minimumReleaseAge` (7 days) applies to any new dependency.

## 4. Approaches considered

1. **Orbit's own server-side OAuth (authorization code + PKCE). Chosen, per parent §7.1/7.2.**
   - The flow is separate from sign-in and asks for calendar scopes only when Connect is pressed.
   - The refresh token is encrypted in the app with AES-256-GCM, using a server-only key.
   - It is stored in `connection_secrets`, which only the service role can read.
2. **Reuse the Supabase Google sign-in token. Rejected.**
   - Supabase doesn't persist the provider refresh token.
   - Users who signed in by magic link couldn't connect.
   - It would ask for calendar access at sign-in, breaking incremental consent.
3. **Supabase Vault for the secrets. Rejected.**
   - It works, but the key would live with the data, so a database dump alone could reveal tokens.
   - App-level encryption keeps the key outside the database.

Google is called with `fetch` plus Zod-validated responses, not the `googleapis` package. That keeps
the code small, with no heavy dependency, and testable with fixtures. iCal parsing uses a maintained
library (builder's choice, for example `ical.js`) rather than a hand-written parser.

## 5. Design

### 5.1 Data (one migration)

All tables follow parent §6.2: `owner_id` cascades from `auth.users`, RLS is `to authenticated`
with an ownership predicate and `with check`, and Stage 1's least-privilege grants apply.

- `connections`:
  - `provider` (`google` | `canvas`), unique per owner.
  - `status` (`active` | `needs_reauth` | `error`).
  - `account_label`: the Google email, shown to the user only.
  - `last_synced_at`, `last_error_code`.
  - `sync_started_at`: a lease that stops two syncs of the same connection running at once.
- `connection_secrets`:
  - `connection_id` (primary key, cascades), `ciphertext`, `iv`, `auth_tag`, `key_version`.
  - RLS is enabled with no policies. Grants are revoked from `anon` and `authenticated`. Only the
    service role reads it.
- `calendar_sources`:
  - `connection_id`, `external_id`, `name`, `color`, `included`, `default_life_area_id`
    (nullable, set null on area delete), `sync_token`, `last_synced_at`.
  - Unique `(connection_id, external_id)`. Canvas has one source.
- `events`, the subset of parent §6.2 needed now:
  - `source` (`orbit` | `google` | `canvas`), `external_id`, `ical_uid`, `etag`,
    `calendar_source_id`.
  - Timing: either `start_at`, `end_at`, `time_zone`, or `start_date`, `end_date`. A check
    constraint enforces exactly one of the two shapes.
  - `title`, `notes`, `location`, `cancelled`, `busy` (false for Google events marked free).
  - `life_area_id` is for Orbit-native events only (Stage 3). Synced rows get their area when read
    (§5.4).
  - One row **per calendar**: unique `(owner_id, calendar_source_id, external_id)`. The same invite
    on two included calendars can't overwrite itself. The agenda shows rows sharing an `ical_uid`
    once.
- `tasks`, minimal, for Canvas assignments:
  - `title`, due as either `due_at` or `due_date` + `due_time_zone`, `status`, `source`,
    `external_id`, `calendar_source_id`.
  - `status` uses Stage 1's `TaskStatus` values (`todo` | `in_progress` | `blocked` | `done` |
    `cancelled`), so Stage 4 needs no constraint change.
  - Unique `(owner_id, calendar_source_id, external_id)`.
  - Stage 4 extends this table.
- **What a sync may overwrite.** Only source-owned columns: title, times, location, notes, etag,
  cancelled, busy. Orbit-owned columns (`status`, and later overlays and scheduling) are never
  touched by a sync.
- `event_overlays` is not created yet (Stage 3).

### 5.2 Google flow

1. **Start.** Connect → `GET /api/connections/google/start` sets a short-lived, httpOnly, SameSite=Lax
   cookie holding `state` and the PKCE verifier. It redirects to Google with:
   - the two read-only scopes;
   - `access_type=offline`, `prompt=consent`, `include_granted_scopes=true`;
   - redirect URI `${SITE_URL}/api/connections/google/callback`.
2. **Callback.** `GET /api/connections/google/callback`:
   - checks `state` against the cookie, then deletes the cookie;
   - requires a signed-in actor;
   - exchanges the code (with the client secret, server-side) and requires a refresh token;
   - encrypts and stores the refresh token;
   - lists the calendars into `calendar_sources`. The primary calendar is included and the others
     start excluded. Default areas are pre-filled by keyword match on the calendar name;
   - redirects to `/settings/connections?picked=google`, where the picker opens.

   A denied consent, a state mismatch or a missing refresh token redirects back with an error code
   that is shown in plain words.
3. **Tokens.** Access tokens are minted from the refresh token on each sync and never stored. A 400
   `invalid_grant` marks the connection `needs_reauth` ("Reconnect Google Calendar").
4. **Events.** Each included calendar is fetched with `singleEvents=true` over a rolling window: 8
   weeks back, 26 weeks ahead.
   - Later syncs use that calendar's `syncToken`, except that a full window pull older than 7 days
     is redone (`window_pulled_at`), so the window rolls forward.
   - A 410 response clears the token and re-pulls that calendar.
   - Every sync first re-lists the calendars: new ones appear in the picker (unticked), and a
     calendar gone at Google (no longer listed, or a 404/403 on its events) is unticked and its
     items deleted, without failing the connection.
   - A zero-length event gets one hour (timed) or one day (all-day), as for Canvas.
   - If Google forbids combining `timeMin`/`timeMax` with sync tokens, the builder picks the
     documented pattern and records it.
5. **Rows.** Cancelled instances set `cancelled = true`. Recurring instances are separate rows keyed
   by instance id.
6. **Which events count.**
   - Skipped: invites the user declined, and the `workingLocation` and `birthday` event types.
   - Kept: out-of-office and focus time, because they are real blocks.
   - Kept with `busy = false`: events marked free.
7. **History.** Only events Google reports as deleted or cancelled change. Events that roll out of
   the 8-weeks-back window are kept.

### 5.3 Canvas flow

1. **Validation.** The pasted URL must:
   - be `https` on port 443;
   - have a hostname that isn't an IP literal;
   - have a path matching `/feeds/calendars/*.ics`.
2. **Fetching, guarded against SSRF:**
   - resolve DNS and refuse private, loopback, link-local and metadata ranges;
   - follow no redirects to other hosts;
   - 10 s timeout, 5 MB body cap.
   - In `APP_ENV=test` only, an allowlisted fixture host is permitted for E2E.
3. **Storage.** The URL is stored encrypted, like a token. Fetches use `If-None-Match` /
   `If-Modified-Since` with the stored ETag.
4. **Mapping.**
   - A `VEVENT` whose URL or UID marks an assignment becomes a task. The due time is its `DTSTART`,
     or a date when it's date-only.
   - Other `VEVENT`s become events.
   - An item that disappears from the feed is deleted only if it was still upcoming. Past items are
     kept, so history survives when the feed drops old terms.
   - The course code from the summary's `[CODE]` suffix is kept in the title for display.

### 5.4 Sync engine (layers)

- **Domain** (pure, fixture-tested):
  - Google event → event row.
  - iCal component → event or task row.
  - Area resolution, computed **when the agenda is read, not stored**. Changing a calendar's
    default area applies at once, and incremental syncs can't leave stale areas. The order:
    1. the calendar's default area;
    2. a keyword-to-kind table ported from the prototype's `AREA_WORDS`: gym/lift/run → `fitness`,
       lecture/exam/quiz/class/homework → `academics`, club/practice/rehearsal/dance/taekwondo →
       `clubs`, interview/career fair → `career`;
    3. the user's first area of that kind by `sort_order`;
    4. no area (grey dot).

    Canvas's calendar default is pre-filled with the first `academics` area, or none if there is
    none.
- **Application:**
  - `syncConnection(ownerId, connectionId, deps, now)` and `syncIfStale(actor, deps, now)`.
  - `connectGoogle`, `connectCanvas`, `disconnect(actor, provider, deps)`, `setCalendarSources`.
  - Ports: `GoogleCalendarClient`, `CanvasFeedClient`, `SecretBox` (encrypt/decrypt),
    repositories.
- **Infrastructure:**
  - Google and Canvas HTTP adapters.
  - `AesGcmSecretBox` (Node `crypto`, key from `TOKEN_ENCRYPTION_KEY`, versioned).
  - Supabase repositories. Secrets are read through the admin client in one adapter,
    `connection-secrets-repository.ts`. That is the second admin-client user, and it stays narrowly
    scoped.
- **Sync on open.** A small client component in the `(app)` layout calls the `syncIfStale` server
  action after first paint. If anything changed, it calls `router.refresh()`. The page always
  renders cached data first.
- **Daily job.** `GET /api/cron/sync` requires `Authorization: Bearer ${CRON_SECRET}` (constant-time
  compare). It walks all active connections with the admin client, syncing each with its owner's id
  scoped explicitly. It is idempotent.
- **Errors.** Errors are stored as codes on the connection (`google_reauth`, `google_rate_limited`,
  `canvas_unreachable`, `canvas_not_a_feed`, …) and shown in plain words. One calendar failing
  doesn't stop the others.

### 5.5 Settings → Connections and the agenda

- **Settings.** A new `connections` section sits beside Account and Data and privacy, laid out like
  the prototype's connection rows:
  - status line: "Synced 3 min ago. 2 calendars.";
  - Connect, Disconnect, Sync now;
  - an "Orbit can / can't" list.

  The prototype's lists promise more than v1 does (writing to an "Orbit" calendar, grades), so the
  copy is corrected to the truth.
  - Google can: "See events on the calendars you pick."
  - Google can't: "See calendars you didn't pick", "Change or delete your events", "Read your
    email".
  - Canvas can: "See assignments, due dates and course events from your calendar feed."
  - Canvas can't: "Submit or change your work", "See grades or messages", "Post anything for you".
- **Google calendar picker.** One row per calendar: color dot, name, an Include switch and a
  default-area select. Saving re-syncs. A hint under the list: "If you added your Canvas calendar
  inside Google, leave it unchecked here and connect Canvas below, so items don't show twice." 
- **Canvas.** A URL field with help text: "In Canvas, open Calendar, then Calendar Feed, and copy
  the link."
- **Agenda.** Today and Week replace their empty states once anything is connected.
  - With no connections they say "Connect your calendar in Settings to see your day here." and link
    to Connections.
  - Times use the profile's time format.

### 5.6 Disconnect

Disconnect:
- revokes the Google token (`POST https://oauth2.googleapis.com/revoke`). A failure is logged by
  code and doesn't block the disconnect;
- deletes the connection, its secret and its sources;
- deletes the synced events and tasks of that provider.

The developer confirmed this (§9). Unticking a calendar in the picker deletes that calendar's events the same way.

### 5.7 Environment

New server-only variables, all required in staging and production:
- `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`;
- `TOKEN_ENCRYPTION_KEY` (32 bytes, base64);
- `CRON_SECRET`.

`SITE_URL` already exists. None of them is `NEXT_PUBLIC_`.

**Developer setup:**
1. In the existing Google client, add the redirect URI
   `http://localhost:3000/api/connections/google/callback`.
2. Add the two calendar scopes under Data access.
3. Copy the client id and secret into `.env.local`.
4. Make sure the app is published (Audience → In production). In Testing mode, refresh tokens
   expire every 7 days and Orbit would ask to reconnect weekly.

Claude generates the local encryption key and cron secret.

## 6. Testing

- **Domain fixtures**, real-shaped and with no personal data:
  - Google: recurring instances, an all-day multi-day event, a cancelled instance, an event in a
    different zone, DST-crossing times, deleted items in an incremental response.
  - iCal: a Canvas assignment with date-time and with date-only due, a course event, the course-code
    suffix.
  - Area keyword resolution.
- **Unit:**
  - SecretBox round trip, a tampered ciphertext fails, wrong key version.
  - OAuth state/PKCE checks.
  - SSRF guard (private IPs, IP literals, wrong scheme or port, wrong path, redirect to another
    host).
  - Cron auth.
  - Sync use cases with fakes: the lease, error codes, one calendar failing, idempotent re-run.
- **Integration (local Supabase):**
  - RLS for every new table with two users.
  - `connection_secrets` is unreadable and unwritable by `authenticated`.
  - Upserts are idempotent.
  - Account deletion cascades the new tables.
- **E2E:**
  - The Connections page renders.
  - A Canvas URL that fails validation shows its error.
  - Canvas connect + sync against the allowlisted fixture host, with the items shown in the agenda.
  - Google isn't E2E-tested against real Google. The developer verifies it by hand with their
    account.

## 7. Left to the builder

- File layout inside modules, the iCal library, exact error-code names, and UI copy beyond §5.5.
- How Google sync tokens combine with the window.
- Whether week rows collapse long days.
- How the Canvas fixture host is served in E2E.
- Adding a Vercel `schedules` entry now or in Stage 7, as long as it stays off until deploy.

## 8. Calls made by Claude (open to correction)

- **Picker defaults.** Only the primary calendar starts included, and the developer opts others in.
  This avoids pulling in shared or holiday calendars by surprise.
- **One row per calendar**, merged by iCal UID when shown (§5.1).
- **History is kept.** Only upcoming items that vanish from a source are deleted (§5.2, §5.3).
- **Areas are computed when read**, from the calendar default, then keyword-to-kind rules (§5.4).
- **Which Google events count.** Declined invites, working-location and birthday events are
  skipped. Free events are kept as not busy (§5.2).
- **Task status** uses Stage 1's `TaskStatus` values (§5.1).
- **Honest copy.** The "can / can't" lists are corrected to what v1 really does.
- **Where Canvas tasks show.** They appear only as "Due" lines in the agenda until Stage 4.

## 9. Decided by the developer

- **Disconnect deletes synced data** (parent §7.2). Disconnecting Google or Canvas deletes that
  source's synced events and tasks; unticking a calendar in the picker deletes that calendar's
  events. Reconnecting or re-ticking pulls them back. The disconnect dialog says so: "Orbit stops
  syncing, deletes its access, and removes the events it brought in."
- **The Google app gets published** (Audience → Publish app) as part of the Stage 2 setup steps.
