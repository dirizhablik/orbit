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
                      └────────────────────────────┘  (M5)       └───────────────────┘
```

**Current state (M0):** only the Next.js application exists. Supabase, authentication, and Google
integration are designed but not implemented (see [ROADMAP.md](./ROADMAP.md)).

## Layers

| Layer          | Location                            | Responsibility                                                              | May depend on                         |
| -------------- | ----------------------------------- | --------------------------------------------------------------------------- | ------------------------------------- |
| Presentation   | `src/app/`, `src/components/`       | Routes, layouts, UI components, client interaction.                         | Application, domain (types/constants) |
| Application    | `src/modules/<module>/application/` | Use cases, orchestration, authorization, transaction boundaries, ports.     | Domain                                |
| Domain         | `src/modules/<module>/domain/`      | Entities (Zod schemas + types), invariants, pure policies and calculations. | `zod`, other domain modules only      |
| Infrastructure | `src/infrastructure/`               | Config, logging, and later DB repositories, Google adapter, monitoring.     | Application ports, domain             |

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
- `src/components/**` and `src/app/**/*.tsx`: no direct `@/infrastructure/*` imports. UI reaches
  infrastructure through application use cases, route handlers, or server actions.
- `src/modules/*/application/**`: no presentation-layer imports and no `react`, `next`, or
  `@supabase/*`.

Route handlers (`src/app/**/route.ts`) act as composition roots and may wire up infrastructure,
for example `api/health/route.ts` uses the logger and env.

### Rules

- Domain logic is pure: no I/O, clock, or randomness. Callers pass `now`.
- UI never calls third-party APIs; integrations live behind infrastructure adapters.
- External input is parsed with Zod at server boundaries (route handlers, server actions, sync
  adapters) before it reaches use cases.
- Authentication (who you are) produces an `Actor`. Authorization (what you may touch) is checked
  per object with `requireOwned()` and independently by Postgres RLS.
- Every user-owned record has `ownerId`. Repository ports take `ownerId` on every method, as in
  `TaskRepository`.
- Planning proposals are stored separately from the approved schedule
  ([ADR 0005](./adr/0005-proposals-separate-from-schedule.md)).
- External integrations are idempotent. Upserts use provider ids and etags, and retries are safe.
- Calendar data keeps all-day, recurrence, and time-zone semantics
  ([ADR 0004](./adr/0004-time-and-calendar-semantics.md)).
- Prefer explicit, small interfaces. Add an abstraction only when it marks a real boundary.

## Modules

| Module         | Contents today                                                                                                            |
| -------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `shared`       | Branded ids, time primitives, `localMidnightInstant` (DST-safe), interval overlap, `DomainError`, `Actor`, `requireOwned` |
| `profile`      | `UserProfile`, preferences, onboarding status                                                                             |
| `life-areas`   | `LifeArea`, `DEFAULT_LIFE_AREAS` templates                                                                                |
| `commitments`  | `Commitment`, `Resource`                                                                                                  |
| `tasks`        | `Task`, status transitions, `remainingMinutes`; `TaskRepository` port                                                     |
| `events`       | `CalendarEvent`, `EventTiming`, `Recurrence`, `EventSource`, `eventInstantRange`                                          |
| `goals`        | `Goal`, `goalProgress`                                                                                                    |
| `routines`     | `Routine`, fixed/flexible cadence                                                                                         |
| `planning`     | `TimeBlock`, `ProtectedTime`, `PlanningPreference`, `PlanningProposal` + state machine                                    |
| `capture`      | README only; parser planned for M3                                                                                        |
| `integrations` | `CalendarConnection` (token-free), `GOOGLE_CALENDAR_V1_SCOPES`                                                            |

## Presentation

- App Router with a `(app)` route group whose layout renders `AppShell`: a fixed sidebar at `lg`
  and up, and a top bar with a slide-over `Sheet` below `lg`. Includes a skip link and
  `aria-current` on the active link.
- Routes: `/` (dashboard), `/calendar`, `/tasks`, `/life`, `/planner`, `/settings`, and
  `/api/health`.
- Placeholder pages use `EmptyState`, which names the milestone that delivers each surface
  instead of showing fabricated data.
- Design tokens are CSS variables in `src/app/globals.css` (light and `.dark`). Components use
  semantic tokens only. Theme switching uses `next-themes` with a class strategy.
- UI primitives come from shadcn/ui (radix-nova style) in `src/components/ui/`. They are vendored
  source and may be edited.
- **Server/client boundary:** client components receive serializable props only. For example,
  `SidebarNav` takes a `section` key rather than icon components.

### Rendering model

`cacheComponents` is enabled, so nothing is cached unless marked `use cache`. Request-time data
(cookies, headers) must sit inside `<Suspense>`, and synchronous IO such as `new Date()` cannot
run in the prerendered shell. All current pages prerender statically. `/api/health` opts into
request time with `await connection()`. Once auth lands (M1), authenticated content renders inside
Suspense boundaries.

## Configuration and environment

- `src/infrastructure/config/env-schema.ts` holds the pure Zod contract.
  `server-env.ts` (`server-only`) validates `process.env` lazily on first use.
- Every variable is optional in M0. Validation refuses browser-exposed secrets: any secret-looking
  `NEXT_PUBLIC_*` name (including every `*_KEY` except the publishable/anon key) and any secret-looking
  value (`sb_secret_…`, PEM private keys, service-role JWTs). `next.config.ts` runs this check at
  build time, so the build fails before a secret can be inlined into a client bundle. It also
  requires the publishable key whenever a Supabase URL is set.
- `APP_ENV` (`development | test | staging | production`) is distinct from `NODE_ENV` and fails
  closed. When unset, it comes from `VERCEL_ENV` (`production`→`production`, `preview`→`staging`).
  A production Node process with neither set is rejected rather than treated as development.

## Extension points (deliberately small)

| Future capability    | Where it plugs in                                                                                                     |
| -------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Persistence (M1–M2)  | Implement repository ports in `src/infrastructure/db/`, one adapter per aggregate.                                    |
| Planning engine (M4) | Pure functions in `planning/domain` that emit `PlanningProposal`s; a use case persists them.                          |
| Google Calendar (M5) | `src/infrastructure/google/` adapter mapping to `CalendarEvent` with `source.provider = "google"`.                    |
| LLM features (V2)    | New adapters behind application ports that produce the same draft and proposal types; the deterministic path remains. |

## Explicitly avoided

Microservices, queues, Kubernetes, separate backend languages, and generic entity frameworks. See
[ADR 0001](./adr/0001-modular-monolith-and-layering.md) for when to reconsider.
