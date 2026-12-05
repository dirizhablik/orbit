# Engineering Roadmap

> **Current plan:** the v1 stages are in
> [docs/superpowers/specs/2026-12-04-orbit-v1-design.md](superpowers/specs/2026-12-04-orbit-v1-design.md)
> section 8. **Stage 1 (foundation) is done.** The milestones below are the earlier engineering
> outline and are kept for reference.

Milestone ids (`M0`…`M5`) are historical labels from the earlier outline; the UI no longer uses them.

| Milestone | Theme                                   | Status  |
| --------- | --------------------------------------- | ------- |
| **M0**    | Engineering foundation                  | ✅ Done |
| **M1**    | Auth, persistence & privacy foundation  | ⏭ Next  |
| **M2**    | Core planning data                      | Planned |
| **M3**    | Quick capture                           | Planned |
| **M4**    | Planning engine                         | Planned |
| **M5**    | Google Calendar (read-only)             | Planned |
| V2 / V3   | AI-assisted planning / adaptive copilot | Future  |

## M0 — Foundation (done)

Next.js app shell with responsive navigation; strict TypeScript; lint, format, and test
tooling; Zod domain model for all core entities; authorization helpers; env validation; redacting
logger; health check; security headers; CI; documentation and ADRs; `AGENTS.md` and five Orbit
skills.

## M1 — Auth, persistence & privacy foundation

**Goal:** a signed-in user has a profile and life areas stored in Postgres, protected by RLS, and
can export or delete everything. This is the template every later table follows.

### Steps (in order)

1. **Local Supabase.** Add the `supabase` CLI as a dev dependency (subject to the
   minimum-release-age policy) and run `supabase init`. Commit `supabase/config.toml` after
   reviewing its auth settings (site URL, redirect allow-list, email rate limits). Document
   `supabase start` in the README.
2. **Env becomes strict.** In `env-schema.ts`, require `NEXT_PUBLIC_SUPABASE_URL` and
   `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` when `APP_ENV` is `staging` or `production`, and add
   tests. Update `.env.example`.
3. **First migration** `supabase/migrations/<ts>_profiles_and_life_areas.sql`: tables
   `profiles` and `life_areas` per [DATA_MODEL.md](./DATA_MODEL.md#planned-postgres-mapping--not-yet-migrated),
   with RLS enabled and owner policies in the same file, an `updated_at` trigger, check
   constraints, indexes, and a profile-creation trigger on `auth.users` insert (`security
definer`, fixed `search_path`). Write the rollback note in the PR.
4. **Typed DB access.** Generate types with `supabase gen types typescript --local` into
   `src/infrastructure/db/database.types.ts`, plus a CI check that they are current.
5. **Supabase clients** in `src/infrastructure/supabase/`: `server.ts` (`@supabase/ssr`
   `createServerClient` with cookies, `server-only`), `browser.ts` (publishable key only), and
   `admin.ts` (secret key, `server-only`, used only for account deletion).
6. **Session handling.** `src/proxy.ts` refreshes the session and sets the **nonce-based CSP**
   (closes T-XSS-2). Move the CSP out of `next.config.ts`. Add `getActor()` in
   `src/infrastructure/auth/` that returns an `Actor` from `supabase.auth.getUser()`.
7. **Sign-in.** `/sign-in` with magic link (and optionally Google OAuth sign-in);
   `/auth/callback` route handler (validates `code` and `next` against an allow-list to prevent
   open redirects); sign-out. Unauthenticated access to `(app)` redirects to `/sign-in`.
   Authenticated content renders inside `<Suspense>` (Cache Components).
8. **Repositories and use cases.** Add `ProfileRepository` and `LifeAreaRepository` ports,
   Supabase adapters in `src/infrastructure/db/`, and use cases `getProfile`, `updateProfile`,
   `listLifeAreas`, and `seedDefaultLifeAreas` (on onboarding). Each use case calls
   `requireActor` / `requireOwned`.
9. **Settings → Profile and Data & privacy.** Edit display name, time zone, and preferences
   (server action with Zod parsing). **Export** returns a JSON download of all owned rows.
   **Delete account** requires re-confirmation, then calls the admin client to delete the auth
   user (cascade) and signs out.
10. **Tests.** Integration suite under `tests/integration/` against `supabase start`, covering
    two-user RLS negative tests for every operation, anon denial, and the cascade on deletion.
    Add a CI job with the Supabase CLI. E2E: sign-in via a local Inbucket/Mailpit magic link,
    edit profile, export, delete.
11. **Observability.** `@sentry/nextjs` with PII scrubbing via `redact()`. Add a readiness check
    for the database.
12. **Staging.** Create the staging Supabase project and Vercel preview environment variables.
    Run the `orbit-release` checklist for the first staging deployment.

### Acceptance criteria

- A user can sign in, see their own profile and life areas, and edit them. Sign-out clears the
  session.
- With two users, every cross-user read and write is denied by RLS (integration tests) _and_ by
  `requireOwned` (unit tests).
- No secret key reaches the client bundle. A test greps `.next/static` for the secret key name and
  its value pattern.
- CSP uses nonces; `'unsafe-inline'` is gone from `script-src` in production.
- Export returns complete data. Deletion removes all rows (verified by test).
- CI is green with no secrets except optional Sentry upload. The integration job uses local
  Supabase only.
- The threat model is updated for T-AUTH-*, T-BOLA-1/2, T-XSS-2, and T-RETENTION.

### Risks

| Risk                                                                             | Mitigation                                                                                            |
| -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Cache Components and per-request auth interplay (accidentally caching user data) | Never `use cache` on user-scoped data without a user-keyed cache; review with `orbit-security-review` |
| `@supabase/ssr` cookie refresh edge cases in `proxy`                             | Follow the current Supabase SSR guide; e2e test for session expiry                                    |
| Nonce CSP forces dynamic rendering                                               | Accept it for authenticated routes; keep marketing/error pages static                                 |
| Docker requirement for integration tests                                         | Document it; CI runners have Docker                                                                   |
| Security-definer trigger on `auth.users`                                         | Minimal body, fixed `search_path`, reviewed with the `orbit-db-migration` skill                       |

## M2 — Core planning data

CRUD for life areas, commitments, resources (URL/note; files later), tasks (with subtasks and
status transitions), local events (timed, all-day, recurring with expansion in the event zone),
time blocks, goals, routines, and protected time. Dashboard and Calendar show real data;
FullCalendar for day/week/month views with filtering by area and commitment.

## M3 — Quick capture

Deterministic parser in `capture/domain` (dates, times, durations, relative days, priority hints)
with source spans and explicit ambiguities. A review sheet before saving. Property-based tests for
the parser.

## M4 — Planning engine

Pure, deterministic engine: conflict detection (reusing `findOverlappingPairs`), workload and
overload estimation, task ranking (priority, urgency, remaining effort, feasibility), and work
session suggestions that respect protected time, working windows, and buffers. Output is
`PlanningProposal`s with reasons and confidence. Approve, reject, and apply flows (idempotent).
Planning preferences UI.

## M5 — Google Calendar (read-only)

OAuth authorization-code flow with PKCE and session-bound `state`; read-only scopes only;
encrypted, server-only refresh token store; calendar selection; incremental sync with `syncToken`
(full resync on `410`); idempotent upserts keyed by external id + etag; backoff and rate-limit
handling; disconnect with token revocation and deletion of mirrored events.

## V2 — AI-assisted planning

Syllabus PDF extraction, LLM natural-language capture, briefings, smarter session suggestions,
optional Calendar write (incremental authorization), and preference-aware generation. LLM
features emit the same draft and proposal types, so user approval still applies.

## V3 — Adaptive life copilot

Personalized estimates learned from completion history, what-if simulations, adaptive
recommendations, goal forecasting, more integrations, and possibly native mobile apps.
