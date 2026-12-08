# Architecture

Orbit is a **modular monolith**: one Next.js application and one PostgreSQL database (Supabase),
organized into modules with explicit layer boundaries. The reasons are recorded in
[ADR 0001](./adr/0001-modular-monolith-and-layering.md) and the technology choices in
[ADR 0002](./adr/0002-technology-stack-and-versions.md).

## System context

```
┌──────────┐  HTTPS   ┌────────────────────────────┐  SQL + RLS  ┌───────────────────┐
│ Browser  │ ───────▶ │ Next.js on Vercel          │ ──────────▶ │ Supabase Postgres │
│ (React)  │ ◀─────── │ RSC, route handlers,       │             │ + Supabase Auth   │
└──────────┘          │ server actions             │             └───────────────────┘
                      │                            │  OAuth/REST ┌───────────────────┐
                      │                            │ ──────────▶ │ Google Calendar   │
                      └────────────────────────────┘  (later)    └───────────────────┘
```

**Current state (Stage 1):** the Next.js app, Supabase Auth (email magic link), the `profiles` and
`life_areas` tables with RLS, account export and account deletion are built. Google Calendar and the
remaining entities are designed but not implemented (see [ROADMAP.md](./ROADMAP.md) and the
[v1 spec](./superpowers/specs/2026-12-04-orbit-v1-design.md) section 8).

## Layers

| Layer          | Location                            | Responsibility                                                                      | May depend on                         |
| -------------- | ----------------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------- |
| Presentation   | `src/app/`, `src/components/`       | Routes, layouts, UI components, client interaction.                                 | Application, domain (types/constants) |
| Application    | `src/modules/<module>/application/` | Use cases, orchestration, authorization, transaction boundaries, ports.             | Domain                                |
| Domain         | `src/modules/<module>/domain/`      | Entities (Zod schemas + types), invariants, pure policies and calculations.         | `zod`, other domain modules only      |
| Infrastructure | `src/infrastructure/`               | Config, logging, auth (`getActor`), Supabase clients, DB repositories, CSP helpers. | Application ports, domain             |

Shared, framework-free primitives (ids, time, interval math, errors, owned-entity fields) live in
`src/modules/shared/domain`. Cross-cutting application concerns (`Actor`, authorization) live in
`src/modules/shared/application`.

### Enforced boundaries

`eslint.config.mjs` enforces the boundaries twice. `import/no-restricted-paths` resolves the real
file path, so relative imports such as `../../../infrastructure/...` cannot bypass it.
`no-restricted-imports` blocks framework packages (`react`, `next`, `@supabase/*`, `server-only`,
`node:*`) and gives readable messages:

- `src/modules/*/domain/**`: no imports from `react`, `next`, `@supabase/*`, `@/infrastructure/*`,
  `@/app/*`, `@/components/*`, or any `application` layer.
- `src/components/**` and `src/app/**/*.tsx`: no direct `@/infrastructure/*` imports. Pages and
  components never import infrastructure. Adapters are wired in a server-only `.ts` composition root
  (see below).
- `src/modules/*/application/**`: no presentation-layer imports and no `react`, `next`, or
  `@supabase/*`.

### The composition-root rule

Pages and components never import infrastructure. Wire adapters in a server-only `.ts` composition
root: `src/app/**/data.ts`, `actions.ts`, `*-action.ts` or `route.ts`. The lint rule matches `.tsx`
files, so these `.ts` files are the only place in `src/app` that connects a concrete adapter (for
example `SupabaseProfileRepository`) to a use case. Why: a page then can't reach around the
application layer, and swapping or faking an adapter touches one file. `(app)/data.ts` is the main
one: its `deps()` builds the repositories for the current request.

The Supabase **admin** client (service-role key, bypasses RLS) is used by exactly one file,
`infrastructure/db/account-deleter.ts`, because deleting an auth user needs it. Everything else uses
the per-request client, which carries the user's session so RLS applies.

### Rules

- Domain logic is pure: no I/O, clock, or randomness. Callers pass `now`.
- UI never calls third-party APIs; integrations live behind infrastructure adapters.
- External input is parsed with Zod at server boundaries (route handlers, server actions, sync
  adapters) before it reaches use cases.
- Authentication (who you are) produces an `Actor`. Authorization (what you may touch) is checked
  per object with `requireOwned()` and independently by Postgres RLS.
- Every user-owned record has `ownerId`. Repository ports take `ownerId` on every method, as in
  `TaskRepository`.
- External integrations are idempotent. Upserts use provider ids and etags, and retries are safe.
- Calendar data keeps all-day, recurrence, and time-zone semantics
  ([ADR 0004](./adr/0004-time-and-calendar-semantics.md)).
- Prefer explicit, small interfaces. Add an abstraction only when it marks a real boundary.

## Modules

| Module         | Contents today                                                                                                               |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `shared`       | Branded ids, time primitives, `localMidnightInstant` (DST-safe), interval overlap, `DomainError`, `Actor`, `requireOwned`    |
| `profile`      | `UserProfile`, preferences, onboarding status                                                                                |
| `life-areas`   | `LifeArea`, `DEFAULT_LIFE_AREAS` templates                                                                                   |
| `tasks`        | `Task`, status transitions, `remainingMinutes`; `TaskRepository` port                                                        |
| `events`       | `CalendarEvent`, `EventTiming`, `Recurrence`, `EventSource`, `eventInstantRange`; calendar read model, day layout, URL dates |
| `goals`        | `Goal`, `goalProgress`                                                                                                       |
| `routines`     | `Routine`, fixed/flexible cadence                                                                                            |
| `planning`     | `ProtectedTime`, `PlanningPreference`                                                                                        |
| `capture`      | README only; parser planned                                                                                                  |
| `integrations` | Connections, calendar sources, Google/Canvas mapping, area rules; connect, sync, disconnect and view use cases               |

## Presentation

- App Router with a tabs shell. The `(app)` route group layout renders a top bar with tab
  navigation (`TabNav`), an account menu in the avatar, a first-run card and a bottom add bar on
  mobile. It includes a skip link and `aria-current` on the active tab.
- Routes: `/` (today), `/week`, `/areas`, `/inbox`, `/me`, `/settings/[section]`, `/sign-in`,
  `/auth/callback` and `/auth/sign-out` (route handlers), `/api/export` (account data download) and
  `/api/health`.
- Today (`/?date=`) and Week (`/week?start=`, `/week?view=month&month=`) render the calendar
  views from `loadCalendar(range, now)`; see "Calendar views (Stage 3)". The other tabs are still
  `EmptyState` placeholders instead of fabricated data.
- The design is light only. Tokens are CSS variables in `src/app/globals.css`; components use
  semantic tokens only. There is no theme switching.
- UI primitives come from shadcn/ui (radix-nova style) in `src/components/ui/`. They are vendored
  source and may be edited.
- **Server/client boundary:** client components receive serializable props only.

### Rendering model

Every route is dynamic. The root layout sets `export const instant = false` and awaits
`connection()`. Why: the Content-Security-Policy uses a per-request nonce, and Next only puts that
nonce on scripts that are rendered per request. A prerendered static shell would ship scripts
without it, and the browser would block them. Opting the whole app out of static shells is simpler
and safer than deciding route by route. Route handlers that read the clock or session also call
`connection()`. The `(app)` layout adds its own `instant = false`, and `Chrome` (top bar, profile
load) sits in `<Suspense>` so the page body can stream while the profile loads.

## Calendar integrations (Stage 2)

The `integrations` slice brings Google Calendar and Canvas into Orbit. Since Stage 3b every event is Orbit's own (see "Orbit owns events"); sync only imports.

- **Domain** (`integrations/domain`): connections and calendar sources, pure mapping of Google
  events and Canvas iCal items to synced events and tasks, area rules, and the Google sync window
  (`sync-window.ts`).
- **Application** (`integrations/application`): `connect` (Google OAuth completion, Canvas feed
  link, calendar picker), `sync`, `disconnect` and `views` (`getConnectionsView`, `getCalendar`).
  Ports: connection, source, synced-item and secret repositories, plus the Google and Canvas clients.
- **Infrastructure**: Supabase repositories; `connection_secrets` written through the admin client
  and sealed with AES-256-GCM (`TOKEN_ENCRYPTION_KEY`); `infrastructure/google` (OAuth with PKCE,
  paged Calendar reads) and `infrastructure/canvas` (an SSRF-guarded feed fetch that connects only
  to addresses it checked). Wiring lives in `src/app/(app)/data.ts` (`integrationDeps`).
- **Presentation**: Settings → Connections; synced items show in the calendar views.

Sync triggers. Every one goes through `syncConnection`, which takes a short lease per connection
so two triggers never sync the same connection at once:

| Trigger      | Where                                                         | What it syncs                                  |
| ------------ | ------------------------------------------------------------- | ---------------------------------------------- |
| Connect      | `connectCanvas`                                               | Canvas, right away                             |
| Open the app | `SyncOnOpen` → `syncIfStaleAction`, then `router.refresh()`   | connections not synced in the last 5 minutes   |
| Sync now     | Settings → Connections                                        | all the user's connections                     |
| Picker save  | `setCalendarSources` (also right after Google OAuth)          | Google, with the chosen calendars              |
| Daily job    | `GET /api/cron/sync` with `Authorization: Bearer CRON_SECRET` | every connection (scheduling lands in Stage 7) |

A failed sync is stored on the connection (`last_error_code`, or `needs_reauth`) and shown in
Settings; it never blocks a page. Google syncs a window of 8 weeks back and 26 weeks ahead with
sync tokens; Canvas refetches the feed (with its ETag).

In E2E (`APP_ENV=test` only), `CANVAS_FIXTURE_ORIGIN` sends the reserved host `canvas.test` to a
local fixture server (`tests/e2e/fixtures/canvas-feed-server.mjs`); the URL rule itself stays strict.

## Orbit owns events (Stage 3b)

Google and Canvas are sources, not mirrors. An imported event is an ordinary Orbit `events` row.

- **Imports.** The `imports` table records every Google or Canvas id ever brought in or skipped
  (the "seen" set). Sync imports only unseen items, through `import_events` (one transaction for the
  events and their `imports` rows). It never updates or deletes an event, and never writes to
  Google or Canvas. The one exception: an unedited Canvas duplicate is replaced by its Google copy.
- **Disconnect and untick keep data.** Unticking a calendar or disconnecting keeps its events and
  `imports` rows, so reconnecting never doubles or resurrects anything. Canvas due items (tasks) are
  removed on disconnect; events stay.
- **Recurrence.** A series is one row with an RRULE line (`recurrence`); an edited occurrence is an
  exception row (`recurring_event_id` plus its original start). `occurrences` in
  `events/domain/recurrence.ts` expands series at read time, so a repeating class is not cut off at
  the 26-week sync window.
- **Areas.** `area_set_by_user` marks a life area the user chose. An automatic area write (a
  calendar's default area) does not count as an edit.

## Calendar views (Stage 3)

Today, Week and Month are views over Orbit's events and Canvas due items, shown even with nothing connected.

- **Domain** (`events/domain`): `calendar.ts` builds the read model. `buildCalendar` puts items
  on local days in the profile's zone, as all-day, timed (clipped to each day) and due buckets,
  and marks overdue dues against an injected `now`. `layout.ts` turns a day into placed blocks
  (`layoutDay`, lanes per overlapping cluster), the timeline start, planned and free minutes
  (`dayStats`, real minutes so DST days count right), the Week sentence, Month's `bigItems` and
  the Now state. `navigation.ts` parses `?date=`, `?start=` and `?month=`, falling back to today.
- **Application**: `getCalendar(actor, range, now)` returns the days, areas, which providers are
  connected and the Google sync-window notes.
- **Presentation** (`src/components/calendar/`): `TodayView`, `WeekView` and `MonthView` take plain
  props from their pages. Blocks (`EventBlock`) open a read-only `EventPanel`, beside the timeline
  on Today and in a side sheet on Week; `CalendarSelection` holds the open block, Escape closes it.
  The now line and Now strip refresh every minute (`useNow`) in the profile's zone.

## Request path

```
Browser
  → src/proxy.ts            refreshes the Supabase session cookie; sets the nonce CSP
  → getActor()              verifies the JWT (getClaims) and returns an Actor or null
  → (app)/layout.tsx        gate: no actor → redirect("/sign-in")
  → data.ts / server actions / route handlers
                            parse input with Zod, build adapters via deps()
  → use case                requireActor(actor), then the business rule
  → adapter                 Supabase repository, always scoped to the owner
  → Postgres RLS            re-checks ownership, even if an earlier layer was wrong
```

Each step assumes the one before it could be wrong. The proxy only refreshes the session; it never
authorizes. The layout gate is a convenience redirect. The use case is where authorization
actually happens, and RLS is the last line of defense. If an account is deleted on another device,
its JWT stays valid until it expires, so the `(app)` layout treats a missing profile
(`not_found`) as signed out and redirects to `/sign-in`.

## Configuration and environment

- `src/infrastructure/config/env-schema.ts` holds the pure Zod contract.
  `server-env.ts` (`server-only`) validates `process.env` lazily on first use.
- Every variable is optional. Validation refuses browser-exposed secrets: any secret-looking
  `NEXT_PUBLIC_*` name (including every `*_KEY` except the publishable/anon key) and any secret-looking
  value (`sb_secret_…`, PEM private keys, service-role JWTs). `next.config.ts` runs this check at
  build time, so the build fails before a secret can be inlined into a client bundle. It also
  requires the publishable key whenever a Supabase URL is set.
- `APP_ENV` (`development | test | staging | production`) is distinct from `NODE_ENV` and fails
  closed. When unset, it comes from `VERCEL_ENV` (`production`→`production`, `preview`→`staging`).
  A production Node process with neither set is rejected rather than treated as development.

## Extension points (deliberately small)

| Future capability | Where it plugs in                                                                                                     |
| ----------------- | --------------------------------------------------------------------------------------------------------------------- |
| Persistence       | Implement repository ports in `src/infrastructure/db/`, one adapter per aggregate (profiles and life areas exist).    |
| Planning engine   | Pure functions in `planning/domain` that emit suggestions; stored proposals were dropped in v1.                       |
| Google Calendar   | `src/infrastructure/google/` adapter mapping to `CalendarEvent` with `source.provider = "google"`.                    |
| LLM features (V2) | New adapters behind application ports that produce the same draft and proposal types; the deterministic path remains. |

## Explicitly avoided

Microservices, queues, Kubernetes, separate backend languages, and generic entity frameworks. See
[ADR 0001](./adr/0001-modular-monolith-and-layering.md) for when to reconsider.
